import test from 'node:test'
import assert from 'node:assert/strict'
import { chatCompletion, streamChatAnswer, streamProductAnswer, transcribeAudio } from '../lib/ai.js'
import { ensureVectorIndex, vectorIndexStatus } from '../lib/embeddings.js'
import { indexPendingProducts, indexProductEmbedding, maxEmbeddingAttempts, publicProduct, retryDelayMs } from '../lib/products.js'

test('OpenRouter requests, language choices, streaming, and errors', async (t) => {
  const previousFetch = globalThis.fetch
  const previousKey = process.env.OPENROUTER_API_KEY
  process.env.OPENROUTER_API_KEY = 'test-only-key'

  try {
    await t.test('chat uses the selected DeepSeek model with built-in fetch', async () => {
      globalThis.fetch = async (url, options) => {
        assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions')
        assert.ok(options.headers.Authorization.startsWith('Bearer '))
        const body = JSON.parse(options.body)
        assert.equal(body.model, 'deepseek/deepseek-v4-flash-0731')
        assert.equal(body.stream, false)
        assert.deepEqual(body.reasoning, { enabled: false })
        return Response.json({ choices: [{ message: { content: 'OK' } }] })
      }
      const result = await chatCompletion({
        messages: [{ role: 'user', content: 'Reply OK.' }],
        max_completion_tokens: 16,
      })
      assert.equal(result.choices[0].message.content, 'OK')
    })

    await t.test('transcription sends explicit English and Urdu language codes', async () => {
      for (const language of ['en', 'ur']) {
        globalThis.fetch = async (url, options) => {
          assert.equal(url, 'https://openrouter.ai/api/v1/audio/transcriptions')
          assert.equal(options.body.get('model'), 'openai/whisper-large-v3-turbo')
          assert.equal(options.body.get('language'), language)
          assert.equal(options.body.get('file').name, 'question.webm')
          return Response.json({ text: 'recognized words' })
        }
        const text = await transcribeAudio({
          buffer: Buffer.from('audio'),
          mimetype: 'audio/webm',
        }, language)
        assert.equal(text, 'recognized words')
      }
      await assert.rejects(
        transcribeAudio({ buffer: Buffer.from('audio'), mimetype: 'audio/webm' }, 'hi'),
        /Choose English or Urdu/,
      )
    })

    await t.test('chat streaming handles split SSE chunks and comments', async () => {
      const payload = [
        ': OPENROUTER PROCESSING\n\n',
        'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
        'data: [DONE]\n\n',
      ].join('')
      const bytes = new TextEncoder().encode(payload)
      globalThis.fetch = async () => new Response(new ReadableStream({
        start(controller) {
          for (let index = 0; index < bytes.length; index += 7) {
            controller.enqueue(bytes.slice(index, index + 7))
          }
          controller.close()
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } })
      const tokens = []
      const answer = await streamProductAnswer({
        store: { name: 'Example Store' },
        question: 'Do you have milk?',
        history: [],
        products: [],
        onToken: (token) => tokens.push(token),
      })
      assert.equal(answer, 'Hello')
      assert.deepEqual(tokens, ['Hel', 'lo'])
    })

    await t.test('the shopper final-answer function sends a streaming chat request', async () => {
      globalThis.fetch = async (_url, options) => {
        const body = JSON.parse(options.body)
        assert.equal(body.stream, true)
        assert.equal(body.tool_choice, 'none')
        assert.equal(body.model, 'deepseek/deepseek-v4-flash-0731')
        return new Response(
          'data: {"provider":"Example Provider","choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
          { headers: { 'Content-Type': 'text/event-stream' } },
        )
      }
      const tokens = []
      const answer = await streamChatAnswer({
        messages: [{ role: 'user', content: 'Reply OK.' }],
        tool_choice: 'none',
      }, (token) => tokens.push(token))
      assert.equal(answer, 'OK')
      assert.deepEqual(tokens, ['OK'])
    })

    await t.test('provider credit and mid-stream errors are safe and clear', async () => {
      globalThis.fetch = async () => new Response('not exposed', { status: 402 })
      await assert.rejects(
        chatCompletion({ messages: [{ role: 'user', content: 'Hi' }] }),
        (error) => {
          assert.equal(error.constructor.name, 'HttpError')
          assert.equal(error.upstreamStatus, 402)
          assert.match(error.message, /credits or the spending limit/)
          return true
        },
      )

      globalThis.fetch = async () => new Response(
        'data: {"error":{"code":429},"choices":[{"delta":{"content":""},"finish_reason":"error"}]}\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      )
      await assert.rejects(
        streamProductAnswer({
          store: { name: 'Example Store' },
          question: 'Milk?',
          history: [],
          products: [],
          onToken: () => {},
        }),
        (error) => {
          assert.equal(error.constructor.name, 'HttpError')
          assert.equal(error.upstreamStatus, 429)
          assert.match(error.message, /rate limited/)
          return true
        },
      )

      globalThis.fetch = async () => {
        const cause = Object.assign(new Error('socket unavailable'), { code: 'ECONNREFUSED' })
        throw new TypeError('fetch failed', { cause })
      }
      await assert.rejects(
        chatCompletion({ messages: [{ role: 'user', content: 'Hi' }] }),
        (error) => {
          assert.equal(error.constructor.name, 'HttpError')
          assert.equal(error.providerCauseClass, 'TypeError')
          assert.equal(error.providerCauseMessage, 'fetch failed')
          assert.equal(error.providerCauseCode, 'ECONNREFUSED')
          assert.match(error.message, /Could not reach OpenRouter/)
          return true
        },
      )
    })
  } finally {
    globalThis.fetch = previousFetch
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY
    else process.env.OPENROUTER_API_KEY = previousKey
  }
})

test('failed embeddings retry with a delay and stop after three attempts', async () => {
  const updates = []
  const collection = {
    updateOne: async (_filter, update) => {
      updates.push(update.$set)
      return { matchedCount: 1 }
    },
  }
  const now = new Date('2026-10-22T00:00:00.000Z')
  const product = {
    _id: 'product-1',
    updatedAt: now,
    embeddingStatus: 'pending',
    name: 'Test milk',
    category: 'Dairy',
  }
  const failure = async () => { throw new Error('test failure') }

  const first = await indexProductEmbedding(collection, product, { embedFn: failure, now })
  assert.equal(first.status, 'failed')
  assert.equal(updates[0].embeddingAttempts, 1)
  assert.equal(updates[0].embeddingRetryAt.getTime() - now.getTime(), retryDelayMs(1))

  const second = await indexProductEmbedding(collection, {
    ...product, embeddingStatus: 'failed', embeddingAttempts: 1,
  }, { embedFn: failure, now })
  assert.equal(second.status, 'failed')
  assert.equal(updates[1].embeddingAttempts, 2)
  assert.equal(updates[1].embeddingRetryAt.getTime() - now.getTime(), retryDelayMs(2))

  const third = await indexProductEmbedding(collection, {
    ...product, embeddingStatus: 'failed', embeddingAttempts: 2,
  }, { embedFn: failure, now })
  assert.equal(third.status, 'failed')
  assert.equal(updates[2].embeddingAttempts, maxEmbeddingAttempts)
  assert.equal(updates[2].embeddingRetryAt, null)

  const exhausted = await indexProductEmbedding(collection, {
    ...product, embeddingStatus: 'failed', embeddingAttempts: maxEmbeddingAttempts,
  }, { embedFn: failure, now })
  assert.equal(exhausted.skipped, true)
  assert.equal(updates.length, 3)

  const recovered = await indexProductEmbedding(collection, {
    ...product, embeddingStatus: 'failed', embeddingAttempts: 1,
  }, { embedFn: async () => Array(384).fill(0.1), now })
  assert.equal(recovered.status, 'ready')
  assert.equal(updates[3].embeddingStatus, 'ready')
  assert.equal(updates[3].embeddingRetryAt, null)
  assert.equal(updates[3].embedding.length, 384)

  const visible = publicProduct({ ...product, embeddingAttempts: 1, embeddingRetryAt: now })
  assert.equal('embeddingAttempts' in visible, false)
  assert.equal('embeddingRetryAt' in visible, false)
})

test('vector index status covers missing, building, ready, and unavailable', async () => {
  const collection = (indexes) => ({
    listSearchIndexes: () => ({ toArray: async () => indexes }),
  })
  assert.equal((await vectorIndexStatus(collection([]))).status, 'missing')
  assert.equal((await vectorIndexStatus(collection([{ status: 'BUILDING', queryable: false }]))).status, 'building')
  assert.equal((await vectorIndexStatus(collection([{ status: 'READY', queryable: true }]))).status, 'ready')
  assert.equal((await vectorIndexStatus(collection([{ status: 'FAILED', queryable: false }]))).status, 'unavailable')
  assert.equal((await vectorIndexStatus({
    listSearchIndexes: () => ({ toArray: async () => { throw new Error('test failure') } }),
  })).status, 'unavailable')

  let listed = 0
  let created = 0
  const createdIndex = await ensureVectorIndex({
    listSearchIndexes: () => ({
      toArray: async () => ++listed === 1 ? [] : [{ status: 'READY', queryable: true }],
    }),
    createSearchIndex: async (definition) => {
      created++
      assert.equal(definition.name, 'product_vector')
    },
  })
  assert.equal(created, 1)
  assert.equal(createdIndex.status, 'ready')
})

test('index status is checked even when no products are pending', async () => {
  let checked = 0
  const cursor = {
    sort() { return this },
    limit() { return this },
    async toArray() { return [] },
  }
  const collection = { find: () => cursor }
  const result = await indexPendingProducts({
    database: { collection: () => collection },
    ensureIndexFn: async () => {
      checked++
      return { status: 'ready' }
    },
    autoSchedule: false,
  })
  assert.equal(checked, 1)
  assert.equal(result.processed, 0)
  assert.equal(result.indexStatus, 'ready')
})

test('a model-load outage pauses the batch after one failed product', async () => {
  const now = new Date()
  const updates = []
  const products = [
    { _id: 'one', updatedAt: now, embeddingStatus: 'pending', name: 'Milk', category: 'Dairy' },
    { _id: 'two', updatedAt: now, embeddingStatus: 'pending', name: 'Rice', category: 'Staples' },
  ]
  const cursor = (items) => ({
    sort() { return this },
    limit() { return this },
    async toArray() { return items },
  })
  const collection = {
    find: (filter) => cursor(filter.embeddingStatus === 'pending' ? products : []),
    updateOne: async (filter, update) => {
      updates.push({ id: filter._id, value: update.$set })
      return { matchedCount: 1 }
    },
  }
  const result = await indexPendingProducts({
    database: { collection: () => collection },
    ensureIndexFn: async () => ({ status: 'ready' }),
    embedFn: async () => {
      const error = new Error('test outage')
      error.name = 'EmbeddingModelUnavailableError'
      throw error
    },
    autoSchedule: false,
  })
  assert.equal(result.processed, 1)
  assert.equal(result.failed, 1)
  assert.deepEqual(updates.map((update) => update.id), ['one'])
})
