import test from 'node:test'
import assert from 'node:assert/strict'
import { createRetrievalTools } from '../lib/retrieval.js'
import { searchProductCandidates } from '../lib/search.js'
import { visibleKnowledgeResults } from '../lib/knowledge.js'
import { runStoreAgent } from '../lib/agent.js'

function cursor(items) {
  return {
    limit(count) { items = items.slice(0, count); return this },
    async toArray() { return structuredClone(items) },
  }
}

function testDatabase() {
  const products = [
    { storeId: 'store-a', productId: 'A-MILK', name: 'Store A Milk', brand: 'A', category: 'Dairy',
      pricePkr: 300, salePricePkr: 300, stockStatus: 'In Stock', stockQty: 8,
      embeddingStatus: 'ready', updatedAt: new Date('2026-10-23T00:00:00Z') },
    { storeId: 'store-b', productId: 'B-MILK', name: 'Store B Milk', brand: 'B', category: 'Dairy',
      pricePkr: 900, salePricePkr: 900, stockStatus: 'In Stock', stockQty: 2,
      embeddingStatus: 'ready', updatedAt: new Date('2026-10-23T00:00:00Z') },
  ]
  return {
    products,
    collection(name) {
      if (name !== 'products') throw new Error('Unexpected collection')
      return {
        find: ({ storeId }) => cursor(products.filter((item) => item.storeId === storeId)),
        findOne: async ({ storeId, productId }) => structuredClone(
          products.find((item) => item.storeId === storeId && item.productId === productId) || null,
        ),
        aggregate: () => { throw new Error('Vector index is building') },
      }
    },
  }
}

function toolsFor(db, storeId) {
  return createRetrievalTools({
    db,
    store: { _id: storeId },
    user: { _id: 'shopper-1' },
    productSearch: (database, selectedStore, query) => searchProductCandidates(database, selectedStore, query, {
      embedFn: async () => [1],
      expandTermsFn: async () => '',
    }),
    knowledgeSearch: async (_database, selectedStore, query) => query.includes('return')
      ? [{ sourceId: selectedStore + '-policy', title: selectedStore + ' Returns', version: 1,
        text: 'Unopened products may be returned.', updatedAt: new Date('2026-10-23T00:00:00Z') }]
      : [],
  })
}

test('all retrieval tools keep the selected store and keyword search survives a stale vector index', async () => {
  const errors = []
  const originalError = console.error
  console.error = (...parts) => errors.push(parts.join(' '))
  try {
    const db = testDatabase()
    const storeA = toolsFor(db, 'store-a')
    const storeB = toolsFor(db, 'store-b')
    const aProducts = await storeA.search_products({ query: 'milk' })
    assert.deepEqual(aProducts.products.map((item) => item.productId), ['A-MILK'])
    assert.equal(aProducts.products[0].matchedBy, 'keyword')
    assert.deepEqual((await storeB.search_products({ query: 'milk' })).products.map((item) => item.productId), ['B-MILK'])
    assert.equal((await storeA.get_product_availability({ productId: 'B-MILK' })).status, 'no_match')
    assert.equal((await storeA.get_product_availability({ productId: 'A-MILK' })).product.pricePkr, 300)
    assert.deepEqual((await storeA.search_store_knowledge({ query: 'return' })).documents
      .map((item) => item.sourceId), ['store-a-policy'])
    assert.deepEqual((await storeB.search_store_knowledge({ query: 'return' })).documents
      .map((item) => item.sourceId), ['store-b-policy'])
    await assert.rejects(storeA.search_store_knowledge({ query: 'return', storeId: 'store-b' }), /Invalid query/)
    assert.ok(errors.some((message) => message.includes('vector search unavailable')))
  } finally {
    console.error = originalError
  }
})

test('a fresh stock edit changes the next typed and voice-style answer and source time', async () => {
  const db = testDatabase()
  const store = { _id: 'store-a', name: 'Store A' }
  const user = { _id: 'shopper-1' }
  const complete = async (request) => {
    const name = request.tool_choice?.function?.name
    const args = name === 'search_products' ? { query: 'Store A Milk' } : { productId: 'A-MILK' }
    return { choices: [{ message: { content: null, tool_calls: [{
      id: 'call-' + name, type: 'function', function: { name, arguments: JSON.stringify(args) },
    }] } }] }
  }
  const stream = async (request, onToken) => {
    const evidence = request.messages.filter((item) => item.role === 'tool')
      .map((item) => JSON.parse(item.content)).find((item) => item.product?.productId === 'A-MILK')
    const answer = evidence.product.available
      ? 'Store A Milk has ' + evidence.product.stockQty + ' units in stock.'
      : 'Store A Milk is out of stock.'
    onToken(answer)
    return answer
  }
  const makeTools = (context) => createRetrievalTools({
    ...context,
    productSearch: async (_database, storeId) => [{
      product: db.products.find((item) => item.storeId === storeId && item.productId === 'A-MILK'),
      score: 1, matchedBy: 'keyword',
    }],
    knowledgeSearch: async () => [],
  })
  const ask = (history = []) => runStoreAgent({
    db, store, user, question: 'Is Store A Milk available?', history,
    complete, stream, makeTools,
  })
  const before = await ask()
  assert.match(before.answer, /8 units in stock/)
  assert.equal(before.sources[0].updatedAt.toISOString(), '2026-10-23T00:00:00.000Z')

  db.products[0].stockQty = 0
  db.products[0].stockStatus = 'Out of Stock'
  db.products[0].updatedAt = new Date('2026-10-23T01:00:00.000Z')
  const after = await ask([{ role: 'user', content: 'Answer the next question in English.' }])
  assert.match(after.answer, /out of stock/)
  assert.equal(after.sources[0].id, before.sources[0].id)
  assert.equal(after.sources[0].stockQty, 0)
  assert.equal(after.sources[0].updatedAt.toISOString(), '2026-10-23T01:00:00.000Z')
})

test('only current public policy chunks survive replacement or deletion', () => {
  const storeId = 'store-a'
  const chunks = [
    { storeId, sourceId: 'returns', revisionId: 'old', visibility: 'public',
      title: 'Old Returns', chunkIndex: 0, text: 'Thirty days.' },
    { storeId, sourceId: 'returns', revisionId: 'new', visibility: 'public',
      title: 'New Returns', chunkIndex: 0, text: 'Seven days.' },
    { storeId, sourceId: 'private', revisionId: 'private', visibility: 'draft',
      title: 'Owner Notes', chunkIndex: 0, text: 'Owner-only instructions.' },
    { storeId: 'store-b', sourceId: 'other', revisionId: 'other', visibility: 'public',
      title: 'Other Store', chunkIndex: 0, text: 'Other store policy.' },
  ]
  const sources = [
    { storeId, sourceId: 'returns', revisionId: 'new', visibility: 'public', title: 'New Returns', version: 2 },
    { storeId, sourceId: 'private', revisionId: 'private', visibility: 'draft', title: 'Owner Notes', version: 1 },
    { storeId: 'store-b', sourceId: 'other', revisionId: 'other', visibility: 'public', title: 'Other Store', version: 1 },
  ]
  const current = visibleKnowledgeResults(chunks, sources, storeId)
  assert.deepEqual(current.map((item) => [item.sourceId, item.version, item.text]), [
    ['returns', 2, 'Seven days.'],
  ])
  assert.deepEqual(visibleKnowledgeResults(chunks, sources.filter((item) => item.sourceId !== 'returns'), storeId), [])
})
