import { pipeline, env } from '@huggingface/transformers'
import { fileURLToPath } from 'node:url'

env.cacheDir = fileURLToPath(new URL('../.cache/', import.meta.url))
env.allowRemoteModels = true

const modelId = 'Xenova/multilingual-e5-small'
let modelPromise

async function model() {
  if (!modelPromise) {
    modelPromise = pipeline('feature-extraction', modelId, { dtype: 'q8' })
      .catch((error) => {
        modelPromise = undefined
        const failure = new Error('Local embedding model is unavailable', { cause: error })
        failure.name = 'EmbeddingModelUnavailableError'
        throw failure
      })
  }
  return modelPromise
}

export async function embed(text, kind = 'passage') {
  const extractor = await model()
  const output = await extractor(kind + ': ' + text.slice(0, 2000), {
    pooling: 'mean',
    normalize: true,
  })
  const vector = Array.from(output.data)
  if (vector.length !== 384) throw new Error('Unexpected embedding dimensions')
  return vector
}

export const knowledgeIndexName = 'knowledge_vector'

async function namedIndexStatus(collection, name) {
  try {
    const indexes = await collection.listSearchIndexes(name).toArray()
    if (!indexes.length) return { status: 'missing', queryable: false }

    const index = indexes[0]
    const state = String(index.status || '').toUpperCase()
    if (state === 'READY' && index.queryable === true) {
      return { status: 'ready', queryable: true }
    }
    if (state === 'PENDING' || state === 'BUILDING' || state === 'READY') {
      return { status: 'building', queryable: Boolean(index.queryable) }
    }
    return { status: 'unavailable', queryable: Boolean(index.queryable), reason: state || 'UNKNOWN' }
  } catch (error) {
    return { status: 'unavailable', queryable: false, reason: String(error?.name || 'Error') }
  }
}

async function ensureNamedIndex(collection, name, fields) {
  const current = await namedIndexStatus(collection, name)
  if (current.status !== 'missing') return current

  try {
    await collection.createSearchIndex({
      name,
      type: 'vectorSearch',
      definition: { fields },
    })
  } catch (error) {
    return { status: 'unavailable', queryable: false, reason: String(error?.name || 'Error') }
  }

  const after = await namedIndexStatus(collection, name)
  return after.status === 'missing'
    ? { status: 'building', queryable: false }
    : after
}

export function vectorIndexStatus(collection) {
  return namedIndexStatus(collection, 'product_vector')
}

export function knowledgeIndexStatus(collection) {
  return namedIndexStatus(collection, knowledgeIndexName)
}

export function ensureVectorIndex(collection) {
  return ensureNamedIndex(collection, 'product_vector', [
    { type: 'vector', path: 'embedding', numDimensions: 384, similarity: 'cosine' },
    { type: 'filter', path: 'storeId' },
  ])
}

export function ensureKnowledgeIndex(collection) {
  return ensureNamedIndex(collection, knowledgeIndexName, [
    { type: 'vector', path: 'embedding', numDimensions: 384, similarity: 'cosine' },
    { type: 'filter', path: 'storeId' },
    { type: 'filter', path: 'visibility' },
    { type: 'filter', path: 'sourceId' },
  ])
}
