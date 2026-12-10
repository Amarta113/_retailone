import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chunkKnowledgeText, createKnowledgeSource, deleteKnowledgeSource,
  getKnowledgeSource, listKnowledgeSources, maxKnowledgeFileBytes, prepareKnowledgeFile,
  replaceKnowledgeSource, searchStoreKnowledge, setKnowledgeVisibility,
  visibleKnowledgeResults,
} from '../lib/knowledge.js'
import { ensureKnowledgeIndex, knowledgeIndexStatus } from '../lib/embeddings.js'

function file(name, text, mimeType = 'text/plain') {
  return { originalname: name, mimetype: mimeType, buffer: Buffer.from(text) }
}

function matches(document, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some((branch) => matches(document, branch))
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      if ('$in' in expected) return expected.$in.includes(document[key])
      if ('$ne' in expected) return document[key] !== expected.$ne
    }
    return document[key] === expected
  })
}

function memoryDb() {
  const data = { knowledgeSources: [], knowledgeChunks: [] }
  return {
    data,
    collection(name) {
      const items = data[name]
      if (!items) throw new Error('Unknown collection')
      return {
        async findOne(filter) {
          const item = items.find((candidate) => matches(candidate, filter))
          return item ? structuredClone(item) : null
        },
        find(filter) {
          let selected = items.filter((candidate) => matches(candidate, filter))
          return {
            sort(order) {
              const [key, direction] = Object.entries(order)[0]
              selected = selected.sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) * direction)
              return this
            },
            limit(count) {
              selected = selected.slice(0, count)
              return this
            },
            async toArray() {
              return structuredClone(selected)
            },
          }
        },
        async insertOne(item) {
          items.push(structuredClone(item))
          return { insertedId: items.length }
        },
        async insertMany(inserted) {
          items.push(...structuredClone(inserted))
          return { insertedCount: inserted.length }
        },
        async updateOne(filter, update) {
          const item = items.find((candidate) => matches(candidate, filter))
          if (!item) return { matchedCount: 0 }
          Object.assign(item, structuredClone(update.$set))
          return { matchedCount: 1 }
        },
        async updateMany(filter, update) {
          let count = 0
          for (const item of items) {
            if (!matches(item, filter)) continue
            Object.assign(item, structuredClone(update.$set))
            count++
          }
          return { matchedCount: count }
        },
        async deleteOne(filter) {
          const index = items.findIndex((candidate) => matches(candidate, filter))
          if (index < 0) return { deletedCount: 0 }
          items.splice(index, 1)
          return { deletedCount: 1 }
        },
        async deleteMany(filter) {
          let count = 0
          for (let index = items.length - 1; index >= 0; index--) {
            if (!matches(items[index], filter)) continue
            items.splice(index, 1)
            count++
          }
          return { deletedCount: count }
        },
        listSearchIndexes() {
          return { toArray: async () => [] }
        },
      }
    },
  }
}

const fakeEmbedding = async () => Array(384).fill(0.1)

test('knowledge file validation and chunking stay bounded', () => {
  const prepared = prepareKnowledgeFile(file('returns.md', 'Returns are accepted within thirty days.'), 'Returns policy')
  assert.equal(prepared.format, 'md')
  assert.equal(prepared.chunks.length, 1)
  assert.equal(prepared.chunks[0], 'Returns are accepted within thirty days.')
  assert.ok(chunkKnowledgeText('A '.repeat(1500)).length > 1)

  assert.throws(() => prepareKnowledgeFile(file('policy.pdf', 'text'), 'Policy'), /Only .txt and .md/)
  assert.throws(() => prepareKnowledgeFile(
    { originalname: 'policy.txt', mimetype: 'text/plain', buffer: Buffer.from([0xff]) }, 'Policy',
  ), /UTF-8/)
  assert.throws(() => prepareKnowledgeFile(file('policy.txt', 'x'.repeat(maxKnowledgeFileBytes + 1)), 'Policy'), /32 KB/)
  assert.throws(() => prepareKnowledgeFile(file('policy.txt', '  '), 'Policy'), /no usable text/)
})

test('draft approval, store isolation, replacement, and deletion use current chunks only', async () => {
  const db = memoryDb()
  const first = await createKnowledgeSource(
    db, 'store-a', file('returns.md', 'Returns are accepted within thirty days.'),
    'Returns policy', { embedFn: fakeEmbedding },
  )
  assert.equal(first.visibility, 'draft')
  assert.equal(first.version, 1)
  assert.equal((await listKnowledgeSources(db, 'store-a')).length, 1)
  assert.equal((await getKnowledgeSource(db, 'store-a', first.sourceId)).text,
    'Returns are accepted within thirty days.')
  await assert.rejects(getKnowledgeSource(db, 'store-b', first.sourceId), /Document not found/)
  assert.deepEqual(await searchStoreKnowledge(db, 'store-a', 'returns', { embedFn: fakeEmbedding }), [])

  await setKnowledgeVisibility(db, 'store-a', first.sourceId, 'public')
  const visible = await searchStoreKnowledge(db, 'store-a', 'returns', { embedFn: fakeEmbedding })
  assert.equal(visible.length, 1)
  assert.equal(visible[0].title, 'Returns policy')
  assert.deepEqual(await searchStoreKnowledge(db, 'store-b', 'returns', { embedFn: fakeEmbedding }), [])

  const oldChunk = structuredClone(db.data.knowledgeChunks[0])
  const second = await replaceKnowledgeSource(
    db, 'store-a', first.sourceId,
    file('returns.txt', 'Returns are accepted within fourteen days.'),
    'Updated returns policy', { embedFn: fakeEmbedding },
  )
  assert.equal(second.version, 2)
  assert.equal(second.visibility, 'public')
  assert.equal((await getKnowledgeSource(db, 'store-a', first.sourceId)).text,
    'Returns are accepted within fourteen days.')
  assert.equal(db.data.knowledgeChunks.length, 1)
  db.data.knowledgeChunks.push(oldChunk)
  assert.deepEqual(await searchStoreKnowledge(db, 'store-a', 'thirty', { embedFn: fakeEmbedding }), [])
  const current = await searchStoreKnowledge(db, 'store-a', 'fourteen', { embedFn: fakeEmbedding })
  assert.equal(current.length, 1)
  assert.equal(current[0].version, 2)

  await setKnowledgeVisibility(db, 'store-a', first.sourceId, 'draft')
  assert.deepEqual(await searchStoreKnowledge(db, 'store-a', 'fourteen', { embedFn: fakeEmbedding }), [])
  await deleteKnowledgeSource(db, 'store-a', first.sourceId)
  assert.equal(db.data.knowledgeSources.length, 0)
  assert.equal(db.data.knowledgeChunks.length, 0)
})

test('result filtering rejects private, stale, and cross-store chunks', () => {
  const source = {
    storeId: 'store-a', sourceId: 'source-1', revisionId: 'current',
    visibility: 'public', title: 'Hours', version: 2, updatedAt: new Date(),
  }
  const base = {
    storeId: 'store-a', sourceId: 'source-1', revisionId: 'current',
    visibility: 'public', chunkIndex: 0, text: 'Open at nine',
  }
  const results = visibleKnowledgeResults([
    { ...base, storeId: 'store-b' },
    { ...base, visibility: 'draft' },
    { ...base, revisionId: 'old' },
    base,
    base,
  ], [source], 'store-a')
  assert.equal(results.length, 1)
  assert.equal(results[0].text, 'Open at nine')
})

test('knowledge_vector indexes the embedding and store/public filters', async () => {
  let listed = 0
  let definition
  const collection = {
    listSearchIndexes: () => ({
      toArray: async () => ++listed === 1 ? [] : [{ status: 'READY', queryable: true }],
    }),
    createSearchIndex: async (value) => { definition = value },
  }
  const state = await ensureKnowledgeIndex(collection)
  assert.equal(state.status, 'ready')
  assert.equal(definition.name, 'knowledge_vector')
  assert.equal(definition.type, 'vectorSearch')
  assert.deepEqual(
    definition.definition.fields.filter((field) => field.type === 'filter').map((field) => field.path),
    ['storeId', 'visibility', 'sourceId'],
  )
  assert.equal((await knowledgeIndexStatus({ listSearchIndexes: () => ({
    toArray: async () => [{ status: 'BUILDING', queryable: false }],
  }) })).status, 'building')
})
