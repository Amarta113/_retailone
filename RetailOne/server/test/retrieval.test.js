import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeProduct, productText, productUpdateForEdit } from '../lib/products.js'
import { searchProductCandidates } from '../lib/search.js'
import { createRetrievalTools, retrievalToolDefinitions } from '../lib/retrieval.js'

function product(overrides = {}) {
  return {
    ...normalizeProduct({
      productId: 'SKU0001',
      name: 'Full Cream Milk',
      brand: 'Example',
      category: 'Dairy',
      subcategory: 'Milk',
      packSize: '1 L',
      description: 'Fresh full cream milk',
      ingredients: 'Cow milk',
      tags: 'dairy|milk',
      pricePkr: 340,
      stockQty: 10,
    }),
    storeId: 'store-a',
    embedding: Array(384).fill(0.1),
    embeddingStatus: 'ready',
    updatedAt: new Date('2026-10-23T00:00:00.000Z'),
    ...overrides,
  }
}

function cursor(items) {
  let selected = items
  return {
    sort(order) {
      const [field, direction] = Object.entries(order)[0]
      selected = selected.sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0) * direction)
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
}

function memoryDb() {
  const state = {
    products: [
      product(),
      product({ productId: 'SKU0002', name: 'Low Fat Milk', stockQty: 4, stockStatus: 'Low Stock' }),
      product({ productId: 'SKU0099', storeId: 'store-b', name: 'Other Store Milk' }),
    ],
    knowledgeSources: [
      {
        storeId: 'store-a', sourceId: 'policy-1', revisionId: 'current',
        visibility: 'public', title: 'Returns policy', version: 2,
        updatedAt: new Date('2026-10-23T00:00:00.000Z'),
      },
      {
        storeId: 'store-a', sourceId: 'policy-2', revisionId: 'private',
        visibility: 'draft', title: 'Private policy', version: 1,
        updatedAt: new Date('2026-10-23T00:00:00.000Z'),
      },
      {
        storeId: 'store-b', sourceId: 'policy-3', revisionId: 'other',
        visibility: 'public', title: 'Other store policy', version: 1,
        updatedAt: new Date('2026-10-23T00:00:00.000Z'),
      },
    ],
    knowledgeChunks: [
      {
        storeId: 'store-a', sourceId: 'policy-1', revisionId: 'current',
        visibility: 'public', title: 'Returns policy', chunkIndex: 0,
        text: 'Refund requests are accepted within fourteen days.',
        updatedAt: new Date('2026-10-23T00:00:00.000Z'),
      },
      {
        storeId: 'store-a', sourceId: 'policy-1', revisionId: 'old',
        visibility: 'public', title: 'Old returns policy', chunkIndex: 0,
        text: 'Refund requests are accepted within thirty days.',
        updatedAt: new Date('2026-10-22T00:00:00.000Z'),
      },
      {
        storeId: 'store-a', sourceId: 'policy-2', revisionId: 'private',
        visibility: 'draft', title: 'Private policy', chunkIndex: 0,
        text: 'Private refund instructions.',
        updatedAt: new Date('2026-10-23T00:00:00.000Z'),
      },
      {
        storeId: 'store-b', sourceId: 'policy-3', revisionId: 'other',
        visibility: 'public', title: 'Other store policy', chunkIndex: 0,
        text: 'Other store refund instructions.',
        updatedAt: new Date('2026-10-23T00:00:00.000Z'),
      },
    ],
  }
  return {
    state,
    collection(name) {
      if (name === 'products') {
        return {
          find: (filter) => cursor(state.products.filter((item) => item.storeId === filter.storeId)),
          findOne: async (filter) => structuredClone(state.products.find((item) =>
            item.storeId === filter.storeId && item.productId === filter.productId) || null),
          aggregate: (pipeline) => {
            const queryVector = pipeline[0].$vectorSearch.queryVector
            if (queryVector[0] === 0) {
              return cursor([{ ...state.products[0], vectorScore: 0.89 }])
            }
            return cursor([
              { ...state.products[0], vectorScore: 0.95 },
              { ...state.products[1], vectorScore: 0.92 },
              { ...state.products[2], vectorScore: 0.99 },
            ])
          },
        }
      }
      if (name === 'knowledgeChunks') {
        return {
          listSearchIndexes: () => cursor([]),
          find: (filter) => cursor(state.knowledgeChunks.filter((item) =>
            item.storeId === filter.storeId && item.visibility === filter.visibility)),
        }
      }
      if (name === 'knowledgeSources') {
        return {
          find: (filter) => cursor(state.knowledgeSources.filter((item) =>
            item.storeId === filter.storeId && item.visibility === filter.visibility &&
            filter.sourceId.$in.includes(item.sourceId))),
        }
      }
      throw new Error('Unknown collection')
    },
  }
}

function toolsFor(db) {
  return createRetrievalTools({
    db,
    store: { _id: 'store-a', name: 'Test Store' },
    user: { _id: 'customer-1' },
    productSearch: (database, storeId, query) => searchProductCandidates(database, storeId, query, {
      embedFn: async (text) => [text === 'unicorn rocket' ? 0 : 1],
      expandTermsFn: async () => '',
    }),
  })
}

test('search_products combines keyword and vector evidence for the selected MongoDB store', async () => {
  const db = memoryDb()
  const tools = toolsFor(db)
  const result = await tools.search_products({ query: 'milk' })
  assert.equal(result.status, 'found')
  assert.equal(result.multipleMatches, true)
  assert.deepEqual(result.products.map((item) => item.productId), ['SKU0001', 'SKU0002'])
  assert.ok(result.products.every((item) => !('stockQty' in item) && !('pricePkr' in item)))
  assert.equal(result.products[0].matchedBy, 'keyword+vector')
  const noMatch = await tools.search_products({ query: 'unicorn rocket' })
  assert.equal(noMatch.status, 'no_match')
  assert.deepEqual(noMatch.products, [])
})

test('get_product_availability reads the next stock and price without re-embedding', async () => {
  const db = memoryDb()
  const tools = toolsFor(db)
  const before = await tools.get_product_availability({ productId: 'SKU0001' })
  assert.equal(before.product.stockQty, 10)
  const record = db.state.products[0]
  const originalEmbedding = record.embedding
  const stockEdit = normalizeProduct({ stockQty: 0 }, record)
  const stockUpdate = productUpdateForEdit(record, stockEdit, new Date('2026-10-23T01:00:00.000Z'))
  assert.equal(stockUpdate.reembed, false)
  assert.equal('embedding' in stockUpdate.update.$set, false)
  Object.assign(record, stockUpdate.update.$set)

  const after = await tools.get_product_availability({ productId: 'SKU0001' })
  assert.equal(after.product.stockQty, 0)
  assert.equal(after.product.stockStatus, 'Out of Stock')
  assert.equal(after.product.available, false)
  assert.equal(after.product.updatedAt.toISOString(), '2026-10-23T01:00:00.000Z')
  assert.equal(record.embedding, originalEmbedding)
  assert.equal(record.embeddingStatus, 'ready')

  const priceEdit = normalizeProduct({ pricePkr: 360 }, record)
  const priceUpdate = productUpdateForEdit(record, priceEdit)
  assert.equal(priceUpdate.reembed, false)
  assert.equal('embedding' in priceUpdate.update.$set, false)
  Object.assign(record, priceUpdate.update.$set)
  assert.equal((await tools.get_product_availability({ productId: 'SKU0001' })).product.pricePkr, 360)

  for (const field of ['name', 'brand', 'category', 'subcategory', 'packSize', 'description', 'ingredients', 'tags']) {
    const changed = normalizeProduct({ [field]: 'Changed ' + field }, record)
    const edit = productUpdateForEdit(record, changed)
    assert.equal(edit.reembed, true, field)
    assert.equal(edit.update.$set.embeddingStatus, 'pending')
  }
  assert.equal(/\b(stock|price|pkr|rupees)\b/i.test(productText(record)), false)
})

test('get_product_availability batches up to three fresh store-scoped IDs', async () => {
  const db = memoryDb()
  const tools = toolsFor(db)
  const definition = retrievalToolDefinitions.find((item) => item.function.name === 'get_product_availability')
  assert.equal(definition.function.parameters.properties.productIds.maxItems, 3)
  const result = await tools.get_product_availability({ productIds: ['SKU0001', 'SKU0002', 'SKU0099'] })
  assert.deepEqual(result.products.map((product) => product.productId), ['SKU0001', 'SKU0002'])
  assert.deepEqual(result.missingProductIds, ['SKU0099'])
  assert.equal(result.products[0].pricePkr, 340)
  await assert.rejects(tools.get_product_availability({ productIds: [] }), /1 to 3/)
  await assert.rejects(tools.get_product_availability({ productIds: ['A', 'B', 'C', 'D'] }), /1 to 3/)
  await assert.rejects(tools.get_product_availability({ productIds: [42] }), /1 to 3/)
  await assert.rejects(tools.get_product_availability({ productIds: ['SKU0001', 'SKU0001'] }), /distinct/)
  await assert.rejects(tools.get_product_availability({ productIds: ['SKU0001'], storeId: 'store-b' }), /1 to 3/)
})

test('search_store_knowledge returns only current approved evidence for the selected store', async () => {
  const tools = toolsFor(memoryDb())
  const result = await tools.search_store_knowledge({ query: 'refund' })
  assert.equal(result.status, 'found')
  assert.equal(result.documents.length, 1)
  assert.equal(result.documents[0].title, 'Returns policy')
  assert.equal(result.documents[0].version, 2)
  assert.match(result.documents[0].text, /fourteen days/)
  const noEvidence = await tools.search_store_knowledge({ query: 'warranty' })
  assert.equal(noEvidence.status, 'no_evidence')
})

test('tool schemas reject model-supplied store and owner fields; CSV demo is separate', async () => {
  const db = memoryDb()
  const tools = toolsFor(db)
  assert.deepEqual(retrievalToolDefinitions.map((item) => item.function.name), [
    'search_products', 'get_product_availability', 'search_store_knowledge',
  ])
  await assert.rejects(tools.search_products({ query: 'milk', storeId: 'store-b' }), /Invalid query/)
  await assert.rejects(tools.get_product_availability({ productId: 'SKU0099', ownerRole: 'seller' }), /productIds must contain/)
  await assert.rejects(tools.search_store_knowledge({ query: 'refund', storeId: 'store-b' }), /Invalid query/)
  assert.equal((await tools.get_product_availability({ productId: 'SKU0099' })).status, 'no_match')
  assert.throws(() => createRetrievalTools({
    db, store: { _id: 'demo-store' }, user: { _id: 'demo-customer' },
  }), /read-only CSV demo/)
})
