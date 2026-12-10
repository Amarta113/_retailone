import { HttpError } from './errors.js'

const transcriptionModel = 'openai/whisper-large-v3-turbo'
const transcriptionUrl = 'https://openrouter.ai/api/v1/audio/transcriptions'
const allowedTypes = new Map([
  ['audio/webm', 'webm'],
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/ogg', 'ogg'],
  ['audio/mp4', 'm4a'],
  ['audio/mpeg', 'mp3'],
])

export function transcriptionLanguage(choice) {
  if (choice === 'english' || choice === 'en') return 'en'
  if (choice === 'urdu' || choice === 'roman-urdu' || choice === 'ur') return 'ur'
  throw new HttpError(400, 'Choose English, Urdu, or Roman Urdu before recording.')
}

export function voiceAnswerHistory(history, choice) {
  transcriptionLanguage(choice)
  const preference = {
    english: 'Answer the next question in English.',
    urdu: 'Answer the next question in Urdu script.',
    'roman-urdu': 'Answer the next question in Roman Urdu using Latin letters.',
    en: 'Answer the next question in English.',
    ur: 'Answer the next question in Urdu script.',
  }[choice]
  return [
    ...(Array.isArray(history) ? history.slice(-5) : []),
    { role: 'user', content: preference },
  ]
}

function transcriptionError(status) {
  if (status === 401) return 'Voice transcription is not configured correctly on the server.'
  if (status === 402) return 'Voice transcription is unavailable because OpenRouter credits or the spending limit were reached.'
  if (status === 403) return 'Voice transcription is blocked by OpenRouter access or spending settings.'
  if (status === 404) return 'The OpenRouter transcription model is unavailable.'
  if (status === 429) return 'Voice transcription is rate limited. Please try again shortly.'
  if ([400, 413, 422].includes(status)) return 'OpenRouter could not process this recording. Please try a shorter recording.'
  return 'Voice transcription is temporarily unavailable. Please try again shortly.'
}

export async function transcribeVoice(file, choice, {
  request = fetch,
  apiKey = process.env.OPENROUTER_API_KEY,
} = {}) {
  const language = transcriptionLanguage(choice)
  const key = apiKey?.trim()
  if (!key) throw new HttpError(503, 'OpenRouter is not configured on the server.')
  if (!file?.buffer?.length) throw new HttpError(400, 'Audio file is required.')
  const mimeType = String(file.mimetype || '').split(';')[0]
  const extension = allowedTypes.get(mimeType)
  if (!extension) throw new HttpError(400, 'Unsupported audio format.')

  const form = new FormData()
  form.append('file', new Blob([file.buffer], { type: mimeType }), 'question.' + extension)
  form.append('model', transcriptionModel)
  form.append('response_format', 'json')
  form.append('language', language)

  let response
  try {
    response = await request(transcriptionUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key },
      body: form,
      signal: AbortSignal.timeout(75000),
      redirect: 'error',
    })
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
    throw new HttpError(503, timedOut
      ? 'Voice transcription took too long. Please try again.'
      : 'Could not reach OpenRouter for voice transcription. Please try again shortly.')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new HttpError(502, transcriptionError(response.status))
  }

  let data
  try {
    data = await response.json()
  } catch {
    throw new HttpError(502, 'OpenRouter returned an invalid transcription response.')
  }
  if (typeof data?.text !== 'string') {
    throw new HttpError(502, 'OpenRouter returned an invalid transcription response.')
  }
  const cost = data.usage?.cost == null ? NaN : Number(data.usage.cost)
  const seconds = data.usage?.seconds == null ? NaN : Number(data.usage.seconds)
  return {
    text: data.text.trim(),
    language,
    usage: {
      model: transcriptionModel,
      costUsd: Number.isFinite(cost) && cost >= 0 ? cost : null,
      seconds: Number.isFinite(seconds) && seconds >= 0 ? seconds : null,
    },
  }
}
