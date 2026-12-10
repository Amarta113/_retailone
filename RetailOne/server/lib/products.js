import { randomUUID } from 'node:crypto'
import { parse } from 'csv-parse/sync'
import { getDb } from './db.js'
import { embed, ensureVectorIndex } from './embeddings.js'
import { HttpError } from './errors.js'

const statuses = ['In Stock', 'Low Stock', 'Out of Stock']
export const maxEmbeddingAttempts = 3
const embeddingBatchSize = 100
let indexing = false
let indexingTimer
let indexingDueAt = Infinity
let rerunRequested = false

function text(value, max = 500) {
  return String(value ?? '').trim().slice(0, max)
}

function numeric(value, label, min = 0, max = 1000000) {
  const number = Number(value)
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new HttpError(400, label + ' must be between ' + min + ' and ' + max)
  }
  return number
}

function boolean(value) {
  return value === true || String(value).toLowerCase() === 'true'
}

export function normalizeProduct(input, existing = {}) {
  const name = text(input.name ?? existing.name, 160)
  const category = text(input.category ?? existing.category, 100)
  if (!name || !category) throw new HttpError(400, 'Name and category are required')

  const pricePkr = numeric(input.pricePkr ?? input.price_pkr ?? existing.pricePkr ?? 0, 'Price')
  const discountPercent = numeric(input.discountPercent ?? input.discount_percent ?? existing.discountPercent ?? 0, 'Discount', 0, 100)
  const saleInput = input.salePricePkr ?? input.sale_price_pkr
  const salePricePkr = saleInput !== undefined
    ? numeric(saleInput, 'Sale price')
    : (input.pricePkr !== undefined || input.price_pkr !== undefined || input.discountPercent !== undefined || input.discount_percent !== undefined)
      ? Math.round(pricePkr * (100 - discountPercent) / 100)
      : existing.salePricePkr ?? pricePkr
  if (salePricePkr > pricePkr) throw new HttpError(400, 'Sale price cannot exceed price')

  const stockQty = Math.floor(numeric(input.stockQty ?? input.stock_qty ?? existing.stockQty ?? 0, 'Stock quantity'))
  let stockStatus = text(input.stockStatus ?? input.stock_status ?? existing.stockStatus, 30)
  if (stockQty === 0) stockStatus = 'Out of Stock'
  else if (!stockStatus) stockStatus = stockQty <= 12 ? 'Low Stock' : 'In Stock'
  if (!statuses.includes(stockStatus)) throw new HttpError(400, 'Invalid stock status')

  return {
    productId: text(input.productId ?? input.product_id ?? existing.productId, 40) || ('SKU-' + randomUUID().slice(0, 8)),
    name,
    brand: text(input.brand ?? existing.brand, 100),
    category,
    subcategory: text(input.subcategory ?? existing.subcategory, 100),
    packSize: text(input.packSize ?? input.pack_size ?? existing.packSize, 80),
    pricePkr,
    discountPercent,
    salePricePkr,
    aisle: text(input.aisle ?? existing.aisle, 40),
    countryOfOrigin: text(input.countryOfOrigin ?? input.country_of_origin ?? existing.countryOfOrigin, 80),
    halal: boolean(input.halal ?? existing.halal),
    vegetarian: boolean(input.vegetarian ?? existing.vegetarian),
    shelfLifeDays: Math.floor(numeric(input.shelfLifeDays ?? input.shelf_life_days ?? existing.shelfLifeDays ?? 0, 'Shelf life')),
    storage: text(input.storage ?? existing.storage, 300),
    ingredients: text(input.ingredients ?? existing.ingredients, 1000),
    stockStatus,
    stockQty,
    description: text(input.description ?? existing.description, 1500),
    tags: text(input.tags ?? existing.tags, 500),
  }
}

export function publicProduct(product) {
  const {
    _id, embedding, embeddingStatus, embeddingAttempts, embeddingRetryAt,
    storeId, vectorScore, ...rest
  } = product
  return { ...rest, id: _id?.toString() }
}

const embeddingSourceFields = [
  'name', 'brand', 'category', 'subcategory', 'packSize',
  'description', 'ingredients', 'tags',
]

export function productText(product) {
  return embeddingSourceFields.map((field) => product[field]).filter(Boolean).join('. ')
}

export function productUpdateForEdit(existing, product, now = new Date()) {
  const reembed = embeddingSourceFields.some((field) =>
    String(existing[field] ?? '') !== String(product[field] ?? ''))
  const fields = { ...product, updatedAt: now }
  if (reembed) {
    Object.assign(fields, {
      embedding: null,
      embeddingStatus: 'pending',
      embeddingAttempts: 0,
      embeddingRetryAt: null,
    })
  }
  return { update: { $set: fields }, reembed }
}

export function parseProductCsv(buffer) {
  const records = parse(buffer, {
    columns: true,
    bom: true,
    skip_empty_lines: true,
    trim: true,
  })
  if (!records.length) throw new HttpError(400, 'CSV has no product rows')
  if (records.length > 5000) throw new HttpError(400, 'CSV has too many rows (maximum 5000)')
  const required = ['product_id', 'name', 'category', 'price_pkr', 'stock_qty']
  for (const key of required) {
    if (!(key in records[0])) throw new HttpError(400, 'Missing CSV column: ' + key)
  }
  return records.map((record, index) => {
    try {
      const product = normalizeProduct(record)
      if (!record.product_id) throw new HttpError(400, 'Product ID is required')
      return product
    } catch (error) {
      throw new HttpError(400, 'CSV row ' + (index + 2) + ': ' + error.message)
    }
  })
}

export function retryDelayMs(attempt) {
  return Math.min(5 * 60 * 1000, 30 * 1000 * 2 ** Math.max(0, attempt - 1))
}

function retryableFilter(now) {
  return {
    embeddingStatus: 'failed',
    $or: [
      { embeddingAttempts: { $exists: false } },
      { embeddingAttempts: { $lt: maxEmbeddingAttempts }, embeddingRetryAt: { $lte: now } },
      { embeddingAttempts: { $lt: maxEmbeddingAttempts }, embeddingRetryAt: null },
    ],
  }
}

export async function indexProductEmbedding(collection, product, { embedFn = embed, now = new Date() } = {}) {
  const previousAttempts = Number.isInteger(product.embeddingAttempts) && product.embeddingAttempts >= 0
    ? product.embeddingAttempts
    : product.embeddingStatus === 'failed' ? 1 : 0
  if (previousAttempts >= maxEmbeddingAttempts) {
    return { status: 'failed', retryAt: null, skipped: true }
  }

  const attempt = previousAttempts + 1
  const filter = {
    _id: product._id,
    updatedAt: product.updatedAt,
    embeddingStatus: product.embeddingStatus,
  }
  let embedding
  try {
    embedding = await embedFn(productText(product))
  } catch (error) {
    const retryAt = attempt < maxEmbeddingAttempts
      ? new Date(now.getTime() + retryDelayMs(attempt))
      : null
    const result = await collection.updateOne(filter, {
      $set: {
        embedding: null,
        embeddingStatus: 'failed',
        embeddingAttempts: attempt,
        embeddingRetryAt: retryAt,
      },
    })
    return {
      status: result.matchedCount ? 'failed' : 'skipped',
      retryAt,
      reason: String(error?.name || 'Error'),
    }
  }

  const result = await collection.updateOne(filter, {
    $set: {
      embedding,
      embeddingStatus: 'ready',
      embeddingAttempts: attempt,
      embeddingRetryAt: null,
    },
  })
  return { status: result.matchedCount ? 'ready' : 'skipped', retryAt: null }
}

export function scheduleIndexing(delayMs = 0) {
  const delay = Math.max(0, Math.floor(Number(delayMs) || 0))
  if (indexing && delay === 0) {
    rerunRequested = true
    return
  }
  const dueAt = Date.now() + delay
  if (indexingTimer && indexingDueAt <= dueAt) return
  if (indexingTimer) clearTimeout(indexingTimer)
  indexingDueAt = dueAt
  indexingTimer = setTimeout(() => {
    indexingTimer = undefined
    indexingDueAt = Infinity
    indexPendingProducts().catch((error) => {
      const message = String(error?.message || '')
      const hint = /TLS|SSL/i.test(message)
        ? 'MongoDB TLS handshake failed; check Atlas Network Access and your network'
        : String(error?.name || 'Error')
      console.error('Indexing unavailable:', hint)
    })
  }, delay)
  indexingTimer.unref?.()
}

export async function indexPendingProducts({
  database,
  embedFn = embed,
  ensureIndexFn = ensureVectorIndex,
  autoSchedule = true,
} = {}) {
  if (indexing) {
    rerunRequested = true
    return { processed: 0, busy: true }
  }
  indexing = true
  let nextDelay = null
  try {
    const db = database || await getDb()
    const collection = db.collection('products')
    const index = await ensureIndexFn(collection)
    if (index.status === 'unavailable') {
      console.error('Vector index unavailable:', index.reason || 'unknown')
    }

    const now = new Date()
    const pending = await collection.find({ embeddingStatus: 'pending' })
      .limit(embeddingBatchSize).toArray()
    const failed = pending.length < embeddingBatchSize
      ? await collection.find(retryableFilter(now))
        .sort({ embeddingRetryAt: 1 }).limit(embeddingBatchSize - pending.length).toArray()
      : []
    const products = [...pending, ...failed]
    let processed = 0
    let failures = 0
    let modelUnavailable = false

    for (const product of products) {
      const result = await indexProductEmbedding(collection, product, { embedFn, now: new Date() })
      if (result.status !== 'skipped') processed++
      if (result.status === 'failed' && !result.skipped) failures++
      if (result.reason === 'EmbeddingModelUnavailableError') {
        modelUnavailable = true
        break
      }
    }
    if (failures) console.error('Product embeddings failed:', failures, 'of', products.length)

    if (autoSchedule) {
      if (modelUnavailable) {
        nextDelay = 30 * 1000
      } else {
        const due = await collection.findOne({
          $or: [{ embeddingStatus: 'pending' }, retryableFilter(new Date())],
        }, { projection: { _id: 1 } })
        if (due) {
          nextDelay = 0
        } else {
          const future = await collection.find({
            embeddingStatus: 'failed',
            embeddingAttempts: { $lt: maxEmbeddingAttempts },
            embeddingRetryAt: { $gt: new Date() },
          }).sort({ embeddingRetryAt: 1 }).limit(1).next()
          if (future) {
            nextDelay = Math.max(0, new Date(future.embeddingRetryAt).getTime() - Date.now())
          }
        }
      }
    }
    return { processed, failed: failures, indexStatus: index.status }
  } finally {
    indexing = false
    const rerun = rerunRequested
    rerunRequested = false
    if (autoSchedule && (rerun || nextDelay !== null)) {
      scheduleIndexing(nextDelay === null ? 0 : nextDelay)
    }
  }
}
