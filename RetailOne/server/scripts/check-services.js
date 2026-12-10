import dotenv from 'dotenv'
import { MongoClient } from 'mongodb'
import { fileURLToPath } from 'node:url'
import { vectorIndexStatus } from '../lib/embeddings.js'

const loadedEnv = dotenv.config({
  path: fileURLToPath(new URL('../../.env', import.meta.url)),
  quiet: true,
})

function safeDetail(value) {
  let detail = String(value ?? '')
  const secrets = [
    ...Object.values(loadedEnv.parsed || {}),
    process.env.OPENROUTER_API_KEY,
    process.env.MONGODB_URI,
    process.env.MONGODB_PASSWORD,
  ]
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) {
      detail = detail.replaceAll(secret, '[redacted]')
    }
  }
  return detail.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\s+/g, ' ').slice(0, 240)
}

let failures = 0

function report(label, status, detail = '') {
  console.log(label + ': ' + status + (detail ? ' (' + detail + ')' : ''))
}

function failed(label, detail) {
  failures++
  report(label, 'failed', detail)
}

function connectionDetails() {
  let raw = process.env.MONGODB_URI?.trim()
  if (!raw) throw new Error('Database configuration missing')
  const username = process.env.MONGODB_USERNAME || ''
  const password = process.env.MONGODB_PASSWORD || ''
  raw = raw.replace(/<username>/gi, encodeURIComponent(username))
    .replace(/<password>/gi, encodeURIComponent(password))
  const parsed = new URL(raw)
  if (!parsed.username && username) parsed.username = username
  if (!parsed.password && password) parsed.password = password
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, '')) || 'retailone'
  return { uri: parsed.toString(), name }
}

async function checkApi() {
  try {
    const response = await fetch('http://127.0.0.1:8000/api/v1/health', {
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) {
      failed('API health', 'HTTP ' + response.status)
      return
    }
    const data = await response.json()
    if (data.status !== 'ok' || data.database !== 'connected') {
      failed('API health', 'degraded')
      return
    }
    report('API health', 'passed', 'database connected; vector index ' + String(data.vectorIndex || 'unknown'))
  } catch (error) {
    failed('API health', String(error?.name || 'Error'))
  }
}

async function checkDatabase() {
  let client
  try {
    const { uri, name } = connectionDetails()
    client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 })
    await client.connect()
    const db = client.db(name)
    await db.command({ ping: 1 })
    report('MongoDB', 'passed')

    const collection = db.collection('products')
    const [stores, products, states, index] = await Promise.all([
      db.collection('stores').countDocuments({}),
      collection.countDocuments({}),
      collection.aggregate([
        { $group: { _id: '$embeddingStatus', count: { $sum: 1 } } },
      ]).toArray(),
      vectorIndexStatus(collection),
    ])
    const counts = Object.fromEntries(states.map((row) => [row._id || 'other', row.count]))
    report('Stores', String(stores))
    report('Products', String(products))
    report('Embeddings', 'ready=' + (counts.ready || 0) +
      ', failed=' + (counts.failed || 0) + ', pending=' + (counts.pending || 0))
    report('product_vector', index.status, index.status === 'unavailable' ? String(index.reason || 'unknown') : '')
    if (index.status === 'missing' || index.status === 'unavailable') failures++
  } catch (error) {
    failed('MongoDB', String(error?.name || 'Error'))
    report('product_vector', 'unavailable', 'database check failed')
  } finally {
    if (client) await client.close()
  }
}

function probeAudio() {
  const sampleRate = 16000
  const samples = sampleRate
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVE', 8)
  wav.write('fmt ', 12)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(sampleRate, 24)
  wav.writeUInt32LE(sampleRate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  for (let index = 0; index < samples; index++) {
    const value = Math.round(Math.sin(2 * Math.PI * 440 * index / sampleRate) * 5000)
    wav.writeInt16LE(value, 44 + index * 2)
  }
  return { buffer: wav, mimetype: 'audio/wav' }
}

function summarizeChatResponse(body, streamed) {
  if (!streamed) {
    const data = JSON.parse(body)
    const choice = data?.choices?.[0]
    return {
      provider: data?.provider || null,
      finishReason: choice?.finish_reason || null,
      contentEmpty: !String(choice?.message?.content || '').trim(),
      providerError: data?.error?.message || null,
    }
  }
  const summary = { provider: null, finishReason: null, contentEmpty: true, providerError: null }
  for (const block of body.replace(/\r\n/g, '\n').split('\n\n')) {
    const data = block.split('\n').filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart()).join('\n')
    if (!data || data === '[DONE]') continue
    const chunk = JSON.parse(data)
    if (chunk.provider) summary.provider = chunk.provider
    if (chunk.choices?.[0]?.finish_reason) summary.finishReason = chunk.choices[0].finish_reason
    if (chunk.choices?.[0]?.delta?.content) summary.contentEmpty = false
    if (chunk.error?.message) summary.providerError = chunk.error.message
  }
  return summary
}

async function checkChat(label, invoke, { streamed = false, expectedTool = null } = {}) {
  const originalFetch = globalThis.fetch
  let httpStatus = null
  let capture = Promise.resolve(null)
  globalThis.fetch = async (url, options) => {
    const response = await originalFetch(url, options)
    if (String(url).includes('/chat/completions')) {
      httpStatus = response.status
      capture = response.clone().text()
        .then((body) => summarizeChatResponse(body, streamed))
        .catch((error) => ({ captureError: error?.constructor?.name || 'Error' }))
    }
    return response
  }

  const started = performance.now()
  let result
  let error
  try {
    result = await invoke()
  } catch (cause) {
    error = cause
  } finally {
    globalThis.fetch = originalFetch
  }
  const elapsedMs = Math.round(performance.now() - started)
  const response = await capture
  if (!error && expectedTool) {
    const calls = result?.choices?.[0]?.message?.tool_calls
    if (!Array.isArray(calls) || !calls.some((call) => call.function?.name === expectedTool)) {
      error = new Error('NoToolCall')
    }
  } else if (!error && !String(streamed ? result : result?.choices?.[0]?.message?.content || '').trim()) {
    error = new Error('EmptyResponse')
  }

  const details = [
    'http=' + (httpStatus ?? 'none'),
    'class=' + safeDetail(error?.constructor?.name || 'none'),
    'message=' + safeDetail(error?.message || 'none'),
    'streaming=' + streamed,
    'provider=' + safeDetail(response?.provider || 'unknown'),
    'finish_reason=' + safeDetail(response?.finishReason || 'none'),
    'content_empty=' + (response?.contentEmpty ?? 'unknown'),
    'time_ms=' + elapsedMs,
  ]
  if (error?.upstreamStatus) details.push('upstream_http=' + error.upstreamStatus)
  if (error?.providerCauseClass) details.push('cause_class=' + safeDetail(error.providerCauseClass))
  if (error?.providerCauseMessage) details.push('cause_message=' + safeDetail(error.providerCauseMessage))
  if (error?.providerCauseCode) details.push('cause_code=' + safeDetail(error.providerCauseCode))
  if (response?.providerError) details.push('provider_message=' + safeDetail(response.providerError))
  if (response?.captureError) details.push('response_parse=' + safeDetail(response.captureError))
  if (error) failed(label, details.join(', '))
  else report(label, 'passed', details.join(', '))
}

async function checkLiveProviders() {
  if (!process.env.OPENROUTER_API_KEY) {
    failed('OpenRouter', 'key not configured')
    return
  }
  const { chatCompletion, streamChatAnswer, transcribeAudio } = await import('../lib/ai.js')
  const { retrievalToolDefinitions } = await import('../lib/retrieval.js')
  await checkChat('OpenRouter chat', () => chatCompletion({
      messages: [{ role: 'user', content: 'Reply with exactly OK.' }],
      max_completion_tokens: 50,
    }))

  await checkChat('OpenRouter tool call', () => chatCompletion({
      messages: [{ role: 'user', content: 'Call lookup_product for milk.' }],
      tools: [{
        type: 'function',
        function: {
          name: 'lookup_product',
          description: 'Find a product',
          parameters: {
            type: 'object',
            properties: { query: { type: 'string' } },
            required: ['query'],
          },
        },
      }],
      tool_choice: { type: 'function', function: { name: 'lookup_product' } },
      max_completion_tokens: 100,
    }), { expectedTool: 'lookup_product' })

  await checkChat('OpenRouter streaming chat', () => streamChatAnswer({
    messages: [{ role: 'user', content: 'Reply with exactly OK.' }],
    tools: retrievalToolDefinitions,
    tool_choice: 'none',
    temperature: 0.1,
    max_completion_tokens: 350,
  }, () => {}), { streamed: true })

  const audio = probeAudio()
  for (const language of ['en', 'ur']) {
    try {
      await transcribeAudio(audio, language)
      report('OpenRouter transcription ' + language, 'passed', 'non-speech probe')
    } catch (error) {
      failed('OpenRouter transcription ' + language, String(error?.name || 'Error'))
    }
  }
}

await checkApi()
await checkDatabase()
if (process.argv.includes('--live')) await checkLiveProviders()
else report('OpenRouter live checks', 'skipped', 'use --live to run small paid requests')
if (failures) process.exitCode = 1
