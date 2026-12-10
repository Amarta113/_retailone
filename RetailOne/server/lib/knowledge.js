import { randomUUID } from 'node:crypto'
import { basename, extname } from 'node:path'
import { embed, knowledgeIndexStatus, knowledgeIndexName } from './embeddings.js'
import { HttpError } from './errors.js'

export const maxKnowledgeFileBytes = 32 * 1024
export const maxKnowledgeChunks = 64
const chunkSize = 900
const chunkOverlap = 100

export function chunkKnowledgeText(text) {
  const content = String(text || '').replace(/\r\n?/g, '\n').trim()
  if (!content) return []
  const chunks = []
  let start = 0
  while (start < content.length) {
    let end = Math.min(start + chunkSize, content.length)
    if (end < content.length) {
      const paragraph = content.lastIndexOf('\n', end)
      const space = content.lastIndexOf(' ', end)
      const boundary = Math.max(paragraph, space)
      if (boundary > start + Math.floor(chunkSize / 2)) end = boundary
    }
    const part = content.slice(start, end).trim()
    if (part) chunks.push(part)
    if (chunks.length > maxKnowledgeChunks) {
      throw new HttpError(413, 'Document is too long for the knowledge library')
    }
    if (end >= content.length) break
    start = Math.max(start + 1, end - chunkOverlap)
  }
  return chunks
}

export function prepareKnowledgeFile(file, title) {
  if (!file?.buffer?.length) throw new HttpError(400, 'Choose a .txt or .md file')
  if (file.buffer.length > maxKnowledgeFileBytes) {
    throw new HttpError(413, 'Knowledge files must be 32 KB or smaller')
  }
  const fileName = basename(String(file.originalname || '').replaceAll('\\', '/')).slice(0, 120)
  const format = extname(fileName).toLowerCase()
  if (format !== '.txt' && format !== '.md') {
    throw new HttpError(415, 'Only .txt and .md knowledge files are supported')
  }
  const mimeType = String(file.mimetype || '').split(';')[0].toLowerCase()
  if (mimeType && !['text/plain', 'text/markdown', 'text/x-markdown', 'application/octet-stream'].includes(mimeType)) {
    throw new HttpError(415, 'Knowledge file must contain plain UTF-8 text')
  }
  const name = String(title || '').trim().slice(0, 120)
  if (name.length < 2) throw new HttpError(400, 'Enter a document title')

  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(file.buffer)
  } catch {
    throw new HttpError(415, 'Knowledge file must use UTF-8 text')
  }
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!text || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) {
    throw new HttpError(400, 'Knowledge file contains no usable text')
  }
  const chunks = chunkKnowledgeText(text)
  if (!chunks.length) throw new HttpError(400, 'Knowledge file contains no usable text')
  return { title: name, fileName, format: format.slice(1), text, chunks }
}

async function embedChunks(chunks, metadata, embedFn) {
  const records = []
  for (const [chunkIndex, text] of chunks.entries()) {
    let embedding
    try {
      embedding = await embedFn(text, 'passage')
    } catch {
      throw new HttpError(503, 'Knowledge indexing is unavailable. Please try again.')
    }
    if (!Array.isArray(embedding) || embedding.length !== 384 ||
      !embedding.every((value) => Number.isFinite(value))) {
      throw new HttpError(503, 'Knowledge indexing returned an invalid vector')
    }
    records.push({ ...metadata, chunkIndex, text, embedding })
  }
  return records
}

export function publicKnowledgeSource(source) {
  return {
    sourceId: source.sourceId,
    title: source.title,
    fileName: source.fileName,
    format: source.format,
    version: source.version,
    visibility: source.visibility,
    chunkCount: source.chunkCount,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
  }
}

export async function listKnowledgeSources(db, storeId) {
  const sources = await db.collection('knowledgeSources')
    .find({ storeId }).sort({ updatedAt: -1 }).limit(100).toArray()
  return sources.map(publicKnowledgeSource)
}

export async function getKnowledgeSource(db, storeId, sourceId) {
  const source = await db.collection('knowledgeSources').findOne({ storeId, sourceId })
  if (!source) throw new HttpError(404, 'Document not found')
  return { source: publicKnowledgeSource(source), text: source.text }
}

export async function createKnowledgeSource(db, storeId, file, title, {
  embedFn = embed, now = new Date(),
} = {}) {
  const prepared = prepareKnowledgeFile(file, title)
  const sourceId = randomUUID()
  const revisionId = randomUUID()
  const metadata = {
    storeId,
    sourceId,
    revisionId,
    title: prepared.title,
    version: 1,
    visibility: 'draft',
    updatedAt: now,
  }
  const chunks = await embedChunks(prepared.chunks, metadata, embedFn)
  const chunkCollection = db.collection('knowledgeChunks')
  try {
    await chunkCollection.insertMany(chunks)
    const source = {
      ...metadata,
      fileName: prepared.fileName,
      format: prepared.format,
      text: prepared.text,
      chunkCount: chunks.length,
      createdAt: now,
    }
    await db.collection('knowledgeSources').insertOne(source)
    return publicKnowledgeSource(source)
  } catch (error) {
    await chunkCollection.deleteMany({ storeId, sourceId, revisionId }).catch(() => {})
    throw error
  }
}

export async function replaceKnowledgeSource(db, storeId, sourceId, file, title, {
  embedFn = embed, now = new Date(),
} = {}) {
  const sourceCollection = db.collection('knowledgeSources')
  const current = await sourceCollection.findOne({ storeId, sourceId })
  if (!current) throw new HttpError(404, 'Document not found')
  const prepared = prepareKnowledgeFile(file, title)
  const revisionId = randomUUID()
  const version = current.version + 1
  const metadata = {
    storeId,
    sourceId,
    revisionId,
    title: prepared.title,
    version,
    visibility: current.visibility,
    updatedAt: now,
  }
  const chunks = await embedChunks(prepared.chunks, metadata, embedFn)
  const chunkCollection = db.collection('knowledgeChunks')
  let activated = false
  try {
    await chunkCollection.insertMany(chunks)
    const result = await sourceCollection.updateOne(
      { storeId, sourceId, revisionId: current.revisionId },
      {
        $set: {
          revisionId,
          title: prepared.title,
          fileName: prepared.fileName,
          format: prepared.format,
          text: prepared.text,
          version,
          chunkCount: chunks.length,
          updatedAt: now,
        },
      },
    )
    if (!result.matchedCount) throw new HttpError(409, 'Document changed while you were replacing it')
    activated = true
    await chunkCollection.deleteMany({ storeId, sourceId, revisionId: { $ne: revisionId } })
  } catch (error) {
    if (!activated) await chunkCollection.deleteMany({ storeId, sourceId, revisionId }).catch(() => {})
    throw error
  }
  return publicKnowledgeSource({
    ...current, ...metadata,
    fileName: prepared.fileName,
    format: prepared.format,
    chunkCount: chunks.length,
  })
}

export async function setKnowledgeVisibility(db, storeId, sourceId, visibility, now = new Date()) {
  if (visibility !== 'draft' && visibility !== 'public') {
    throw new HttpError(400, 'Visibility must be draft or public')
  }
  const sourceCollection = db.collection('knowledgeSources')
  const current = await sourceCollection.findOne({ storeId, sourceId })
  if (!current) throw new HttpError(404, 'Document not found')
  const result = await sourceCollection.updateOne(
    { storeId, sourceId, revisionId: current.revisionId },
    { $set: { visibility, updatedAt: now } },
  )
  if (!result.matchedCount) throw new HttpError(409, 'Document changed while you were updating it')
  await db.collection('knowledgeChunks').updateMany(
    { storeId, sourceId, revisionId: current.revisionId },
    { $set: { visibility, updatedAt: now } },
  )
  return publicKnowledgeSource({ ...current, visibility, updatedAt: now })
}

export async function deleteKnowledgeSource(db, storeId, sourceId) {
  const removed = await db.collection('knowledgeSources').deleteOne({ storeId, sourceId })
  if (!removed.deletedCount) throw new HttpError(404, 'Document not found')
  await db.collection('knowledgeChunks').deleteMany({ storeId, sourceId })
  return { ok: true }
}

function tokens(value) {
  return String(value || '').toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || []
}

function lexicalScore(chunk, terms) {
  const title = String(chunk.title || '').toLowerCase()
  const text = String(chunk.text || '').toLowerCase()
  return terms.reduce((score, term) => score +
    (title.includes(term) ? 3 : 0) + (text.includes(term) ? 1 : 0), 0)
}

export function visibleKnowledgeResults(candidates, sources, storeId, limit = 5) {
  const current = new Map(sources
    .filter((source) => source.storeId === storeId && source.visibility === 'public')
    .map((source) => [source.sourceId, source]))
  const seen = new Set()
  const results = []
  for (const chunk of candidates) {
    const source = current.get(chunk.sourceId)
    const key = chunk.sourceId + ':' + chunk.revisionId + ':' + chunk.chunkIndex
    if (chunk.storeId !== storeId || chunk.visibility !== 'public' ||
      !source || source.revisionId !== chunk.revisionId || seen.has(key)) continue
    seen.add(key)
    results.push({
      sourceId: chunk.sourceId,
      title: source.title,
      version: source.version,
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      updatedAt: source.updatedAt,
    })
    if (results.length >= limit) break
  }
  return results
}

export async function searchStoreKnowledge(db, storeId, question, {
  embedFn = embed, limit = 5,
} = {}) {
  const query = String(question || '').trim()
  if (query.length < 2 || query.length > 300) {
    throw new HttpError(400, 'Knowledge search must be 2 to 300 characters')
  }
  const chunkCollection = db.collection('knowledgeChunks')
  const state = await knowledgeIndexStatus(chunkCollection)
  let vectorCandidates = []
  if (state.status === 'ready') {
    try {
      const queryVector = await embedFn(query, 'query')
      vectorCandidates = await chunkCollection.aggregate([
        {
          $vectorSearch: {
            index: knowledgeIndexName,
            path: 'embedding',
            queryVector,
            numCandidates: 80,
            limit: 20,
            filter: { storeId, visibility: 'public' },
          },
        },
      ]).toArray()
    } catch (error) {
      console.error('Knowledge vector search unavailable:', String(error?.name || 'Error'))
    }
  }

  const terms = tokens(query).filter((term) => term.length >= 2)
  const lexical = await chunkCollection.find({ storeId, visibility: 'public' })
    .sort({ updatedAt: -1 }).limit(3000).toArray()
  const ranked = lexical.map((chunk) => ({ chunk, score: lexicalScore(chunk, terms) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 20).map((entry) => entry.chunk)
  const candidates = [...vectorCandidates, ...ranked]
  if (!candidates.length) return []
  const sourceIds = [...new Set(candidates.map((chunk) => chunk.sourceId))]
  const sources = await db.collection('knowledgeSources').find({
    storeId,
    sourceId: { $in: sourceIds },
    visibility: 'public',
  }).toArray()
  return visibleKnowledgeResults(candidates, sources, storeId, Math.max(1, Math.min(limit, 10)))
}
