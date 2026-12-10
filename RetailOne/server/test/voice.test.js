import test from 'node:test'
import assert from 'node:assert/strict'
import { transcriptionLanguage, transcribeVoice, voiceAnswerHistory } from '../lib/voice.js'

const audio = { buffer: Buffer.from('RIFF test audio'), mimetype: 'audio/wav' }

test('English uses en; Urdu and Roman Urdu use ur in the OpenRouter request', async () => {
  for (const [choice, code] of [
    ['english', 'en'],
    ['urdu', 'ur'],
    ['roman-urdu', 'ur'],
  ]) {
    const result = await transcribeVoice(audio, choice, {
      apiKey: 'test-only-key',
      request: async (url, options) => {
        assert.equal(url, 'https://openrouter.ai/api/v1/audio/transcriptions')
        assert.equal(options.body.get('model'), 'openai/whisper-large-v3-turbo')
        assert.equal(options.body.get('language'), code)
        assert.equal(options.body.get('file').name, 'question.wav')
        return Response.json({ text: '  Do you have milk?  ', usage: { cost: 0.00018, seconds: 2 } })
      },
    })
    assert.equal(transcriptionLanguage(choice), code)
    assert.equal(result.language, code)
    assert.equal(result.text, 'Do you have milk?')
    assert.deepEqual(result.usage, {
      model: 'openai/whisper-large-v3-turbo', costUsd: 0.00018, seconds: 2,
    })
  }
})

test('voice answer preference changes script without replacing the shopper question', () => {
  const history = [{ role: 'assistant', content: 'Hello' }]
  assert.match(voiceAnswerHistory(history, 'english').at(-1).content, /English/)
  assert.match(voiceAnswerHistory(history, 'urdu').at(-1).content, /Urdu script/)
  assert.match(voiceAnswerHistory(history, 'roman-urdu').at(-1).content, /Latin letters/)
  assert.deepEqual(history, [{ role: 'assistant', content: 'Hello' }])
})

test('voice rejects missing language, unsupported audio, and provider credit errors safely', async () => {
  await assert.rejects(transcribeVoice(audio, '', { apiKey: 'test-only-key' }), /Choose English, Urdu, or Roman Urdu/)
  await assert.rejects(transcribeVoice({ ...audio, mimetype: 'application/octet-stream' }, 'english', {
    apiKey: 'test-only-key',
  }), /Unsupported audio format/)
  await assert.rejects(transcribeVoice(audio, 'english', {
    apiKey: 'test-only-key',
    request: async () => new Response('private provider detail', { status: 402 }),
  }), /credits or the spending limit/)
  const withoutUsage = await transcribeVoice(audio, 'english', {
    apiKey: 'test-only-key',
    request: async () => Response.json({ text: 'Hello' }),
  })
  assert.equal(withoutUsage.usage.costUsd, null)
  assert.equal(withoutUsage.usage.seconds, null)
})
