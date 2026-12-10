import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hashPassword, publicUser, requireSeller, verifyPassword } from '../lib/auth.js'
import { normalizeProduct, parseProductCsv, publicProduct } from '../lib/products.js'
import { maxKnowledgeFileBytes, prepareKnowledgeFile } from '../lib/knowledge.js'

test('the supplied catalog imports 106 unique products without changing recorded sale prices', () => {
  const csv = readFileSync(new URL('../../superstore_products.csv', import.meta.url))
  const products = parseProductCsv(csv)
  assert.equal(products.length, 106)
  assert.equal(new Set(products.map((product) => product.productId)).size, 106)
  assert.equal(products[2].productId, 'SKU0003')
  assert.equal(products[2].salePricePkr, 292)
  assert.equal(products.filter((product) => product.stockStatus === 'Out of Stock').length, 6)
})

test('product validation keeps deliberate unavailability and rejects impossible sale prices', () => {
  const product = normalizeProduct({
    name: 'Test milk',
    category: 'Dairy',
    pricePkr: 300,
    stockQty: 5,
    stockStatus: 'Out of Stock',
    productId: '',
  })
  assert.equal(product.stockStatus, 'Out of Stock')
  assert.match(product.productId, /^SKU-/)
  assert.throws(() => normalizeProduct({
    name: 'Test milk',
    category: 'Dairy',
    pricePkr: 100,
    salePricePkr: 150,
  }), /Sale price cannot exceed price/)
})

test('password verification accepts the right password and rejects the wrong one', async () => {
  const stored = await hashPassword('correct-password-123')
  assert.equal(await verifyPassword('correct-password-123', stored), true)
  assert.equal(await verifyPassword('wrong-password-123', stored), false)
})

test('the local demo catalog can find products without MongoDB', async () => {
  const { demoProducts } = await import('../lib/demo.js')
  const { rankLocalProducts } = await import('../lib/search.js')
  const products = demoProducts()
  assert.equal(products.length, 106)
  assert.ok(rankLocalProducts(products, 'cooking oil').some((product) => /oil/i.test(product.name)))
  assert.ok(rankLocalProducts(products, 'doodh').some((product) => /milk/i.test(product.name)))
})

test('the catalog distinguishes similar matches, no match, and zero stock', async () => {
  const { demoProducts } = await import('../lib/demo.js')
  const { rankLocalProducts } = await import('../lib/search.js')
  const products = demoProducts()
  const milk = rankLocalProducts(products, 'milk')
  assert.ok(milk.length > 1)
  assert.ok(milk.every((product) => /milk/i.test(product.name + ' ' + product.category + ' ' + product.description)))
  assert.deepEqual(rankLocalProducts(products, 'unobtainium xylophone'), [])
  const masoor = products.find((product) => product.productId === 'SKU0020')
  assert.equal(masoor.stockQty, 0)
  assert.equal(masoor.stockStatus, 'Out of Stock')
})

test('seller-only middleware rejects customers and accepts sellers', () => {
  let rejected
  requireSeller({ user: { role: 'customer' } }, {}, (error) => { rejected = error })
  assert.equal(rejected.status, 403)
  assert.match(rejected.message, /Seller access required/)
  let allowed = false
  requireSeller({ user: { role: 'seller' } }, {}, (error) => {
    assert.equal(error, undefined)
    allowed = true
  })
  assert.equal(allowed, true)
})

test('knowledge uploads reject oversized files before indexing', () => {
  const file = {
    buffer: Buffer.alloc(maxKnowledgeFileBytes + 1, 65),
    originalname: 'policy.txt',
    mimetype: 'text/plain',
  }
  assert.throws(() => prepareKnowledgeFile(file, 'Test policy'), (error) => {
    assert.equal(error.status, 413)
    return true
  })
})

test('public account and product responses omit private storage fields', () => {
  const account = publicUser({
    _id: 'test-user', email: 'example@example.invalid', role: 'customer',
    passwordHash: 'test-only-hash', createdAt: new Date('2026-10-23T00:00:00Z'),
  })
  assert.equal('passwordHash' in account, false)
  const product = publicProduct({
    productId: 'SKU-TEST', name: 'Test Milk', storeId: 'private-store',
    embedding: [0.1, 0.2], embeddingStatus: 'ready',
  })
  assert.equal('embedding' in product, false)
  assert.equal('storeId' in product, false)
})
