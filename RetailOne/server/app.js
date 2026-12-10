import express from 'express'
import multer from 'multer'
import { randomBytes } from 'node:crypto'
import { getDb } from './lib/db.js'
import { HttpError, assert } from './lib/errors.js'
import {
  createSession, currentUser, demoEnabled, demoUserForLogin, endSession, hashPassword,
  publicUser, requireSeller, requireUser, verifyPassword,
} from './lib/auth.js'
import {
  normalizeProduct, parseProductCsv, productUpdateForEdit, publicProduct, scheduleIndexing,
} from './lib/products.js'
import { rankLocalProducts, searchProducts } from './lib/search.js'
import { vectorIndexStatus, knowledgeIndexStatus, ensureKnowledgeIndex } from './lib/embeddings.js'
import {
  createKnowledgeSource, deleteKnowledgeSource, getKnowledgeSource, listKnowledgeSources,
  maxKnowledgeFileBytes, replaceKnowledgeSource, searchStoreKnowledge, setKnowledgeVisibility,
} from './lib/knowledge.js'
import { demoProducts, demoStore } from './lib/demo.js'
import { streamProductAnswer } from './lib/ai.js'
import { runStoreAgent } from './lib/agent.js'
import { transcribeVoice } from './lib/voice.js'

const app = express()
const router = express.Router()
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } })
const knowledgeUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxKnowledgeFileBytes, files: 1 } })
const loginAttempts = new Map()
const usageWindows = new Map()

function limitUsage(kind, maximum) {
  return (req, _res, next) => {
    const now = Date.now()
    const key = kind + ':' + req.user._id.toString()
    const current = usageWindows.get(key)
    if (!current || current.until < now) {
      usageWindows.set(key, { count: 1, until: now + 60 * 1000 })
      return next()
    }
    current.count += 1
    if (current.count > maximum) return next(new HttpError(429, 'Too many requests. Try again in a minute'))
    if (usageWindows.size > 10000) {
      for (const [entryKey, entry] of usageWindows) {
        if (entry.until < now) usageWindows.delete(entryKey)
      }
    }
    next()
  }
}

app.disable('x-powered-by')
app.use(express.json({ limit: '1mb' }))
app.use((req, _res, next) => {
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    return next(new HttpError(403, 'Cross-site requests are blocked'))
  }
  next()
})

function limitAuth(req, _res, next) {
  const key = req.ip || 'unknown'
  const now = Date.now()
  const entry = loginAttempts.get(key)
  if (!entry || entry.until < now) {
    loginAttempts.set(key, { count: 1, until: now + 10 * 60 * 1000 })
    return next()
  }
  entry.count += 1
  if (entry.count > 30) return next(new HttpError(429, 'Too many attempts. Try again later'))
  next()
}

function slugify(name) {
  return String(name).toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '').slice(0, 50)
}

async function storeBySlug(slug, user) {
  if (user?.demo) {
    if (slug === demoStore.slug) return demoStore
    throw new HttpError(404, 'Store not found')
  }
  const db = await getDb()
  const store = await db.collection('stores').findOne({ slug })
  if (!store) throw new HttpError(404, 'Store not found')
  return store
}

function ownerOnly(store, user) {
  if (user.role !== 'seller' || store.ownerId !== user._id.toString()) {
    throw new HttpError(403, 'You cannot manage this store')
  }
}

function publicStore(store) {
  return {
    id: store._id.toString(),
    slug: store.slug,
    name: store.name,
    description: store.description || '',
    ownerId: store.ownerId,
    createdAt: store.createdAt,
  }
}

router.get('/health', async (_req, res) => {
  try {
    const db = await getDb()
    await db.command({ ping: 1 })
    const [vectorIndex, knowledgeIndex] = await Promise.all([
      vectorIndexStatus(db.collection('products')),
      knowledgeIndexStatus(db.collection('knowledgeChunks')),
    ])
    res.json({
      status: 'ok', database: 'connected',
      vectorIndex: vectorIndex.status, knowledgeIndex: knowledgeIndex.status,
    })
  } catch {
    res.status(503).json({ status: 'degraded', database: 'unavailable' })
  }
})

router.post('/auth/register', limitAuth, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  const password = String(req.body?.password || '')
  const role = req.body?.role === 'seller' ? 'seller' : 'customer'
  assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254, 400, 'Enter a valid email')
  assert(password.length >= 10 && password.length <= 128, 400, 'Password must be 10 to 128 characters')

  const db = await getDb()
  const user = {
    email,
    passwordHash: await hashPassword(password),
    role,
    createdAt: new Date(),
  }
  try {
    const result = await db.collection('users').insertOne(user)
    user._id = result.insertedId
  } catch (error) {
    if (error.code === 11000) throw new HttpError(409, 'Email already registered')
    throw error
  }
  await createSession(req, res, user)
  res.status(201).json({ user: publicUser(user) })
})

router.post('/auth/login', limitAuth, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  const password = String(req.body?.password || '')
  const demo = await demoUserForLogin(email, password)
  if (demo.matched) {
    if (!demo.user) throw new HttpError(401, 'Invalid email or password')
    await createSession(req, res, demo.user)
    return res.json({ user: publicUser(demo.user) })
  }
  const db = await getDb()
  const user = await db.collection('users').findOne({ email })
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw new HttpError(401, 'Invalid email or password')
  }
  await createSession(req, res, user)
  res.json({ user: publicUser(user) })
})

router.get('/auth/me', async (req, res) => {
  const user = await currentUser(req)
  res.json({ user: user ? publicUser(user) : null })
})

router.post('/auth/logout', async (req, res) => {
  await endSession(req, res)
  res.json({ ok: true })
})

router.get('/stores', requireUser, async (req, res) => {
  if (req.user.demo) return res.json({ stores: [publicStore(demoStore)] })
  const db = await getDb()
  const stores = await db.collection('stores').find({}).sort({ createdAt: -1 }).limit(100).toArray()
  res.json({ stores: stores.map(publicStore) })
})

router.post('/stores', requireUser, requireSeller, async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 100)
  const description = String(req.body?.description || '').trim().slice(0, 500)
  assert(name.length >= 2, 400, 'Store name must have at least 2 characters')
  const slug = slugify(name) || 'store'
  const db = await getDb()
  const store = {
    name,
    description,
    slug: slug + '-' + randomBytes(3).toString('hex'),
    ownerId: req.user._id.toString(),
    createdAt: new Date(),
  }
  const result = await db.collection('stores').insertOne(store)
  store._id = result.insertedId
  res.status(201).json({ store: publicStore(store) })
})

router.get('/stores/:slug', requireUser, async (req, res) => {
  res.json({ store: publicStore(await storeBySlug(req.params.slug, req.user)) })
})

router.get('/stores/:slug/products', requireUser, async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  if (req.user.demo) return res.json({ products: demoProducts().map(publicProduct) })
  const db = await getDb()
  const products = await db.collection('products')
    .find({ storeId: store._id.toString() })
    .sort({ name: 1 }).limit(5000).toArray()
  res.json({ products: products.map(publicProduct) })
})

router.post('/stores/:slug/products', requireUser, requireSeller, async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  ownerOnly(store, req.user)
  const product = normalizeProduct(req.body || {})
  const db = await getDb()
  const now = new Date()
  const record = {
    ...product,
    storeId: store._id.toString(),
    embeddingStatus: 'pending',
    embeddingAttempts: 0,
    embeddingRetryAt: null,
    createdAt: now,
    updatedAt: now,
  }
  try {
    const result = await db.collection('products').insertOne(record)
    record._id = result.insertedId
  } catch (error) {
    if (error.code === 11000) throw new HttpError(409, 'Product ID already exists in this store')
    throw error
  }
  scheduleIndexing()
  res.status(201).json({ product: publicProduct(record) })
})

router.patch('/stores/:slug/products/:productId', requireUser, requireSeller, async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  ownerOnly(store, req.user)
  const db = await getDb()
  const collection = db.collection('products')
  const filter = { storeId: store._id.toString(), productId: req.params.productId }
  const existing = await collection.findOne(filter)
  if (!existing) throw new HttpError(404, 'Product not found')
  const product = normalizeProduct(req.body || {}, existing)
  const { update, reembed } = productUpdateForEdit(existing, product, new Date())
  await collection.updateOne(filter, update)
  if (reembed) scheduleIndexing()
  res.json({ product: publicProduct({ ...existing, ...update.$set }) })
})

router.delete('/stores/:slug/products/:productId', requireUser, requireSeller, async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  ownerOnly(store, req.user)
  const db = await getDb()
  const result = await db.collection('products').deleteOne({
    storeId: store._id.toString(),
    productId: req.params.productId,
  })
  if (!result.deletedCount) throw new HttpError(404, 'Product not found')
  res.json({ ok: true })
})

router.post('/stores/:slug/import', requireUser, requireSeller, upload.single('file'), async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  ownerOnly(store, req.user)
  if (!req.file) throw new HttpError(400, 'CSV file is required')
  if (!req.file.originalname.toLowerCase().endsWith('.csv')) {
    throw new HttpError(400, 'Upload a CSV file')
  }
  const products = parseProductCsv(req.file.buffer)
  const ids = products.map((product) => product.productId)
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'CSV contains duplicate product IDs')
  const db = await getDb()
  const now = new Date()
  const storeId = store._id.toString()
  const operations = products.map((product) => ({
    updateOne: {
      filter: { storeId, productId: product.productId },
      update: {
        $set: {
          ...product, storeId, embedding: null, embeddingStatus: 'pending',
          embeddingAttempts: 0, embeddingRetryAt: null, updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      upsert: true,
    },
  }))
  const result = await db.collection('products').bulkWrite(operations, { ordered: false })
  scheduleIndexing()
  res.json({
    imported: products.length,
    inserted: result.upsertedCount,
    updated: result.modifiedCount,
    indexing: 'pending',
  })
})

router.get('/stores/:slug/knowledge/search', requireUser, limitUsage('knowledge', 30), async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  if (req.user.demo) return res.json({ results: [], indexStatus: 'unavailable' })
  const db = await getDb()
  const storeId = store._id.toString()
  const results = await searchStoreKnowledge(db, storeId, req.query.q)
  const index = await knowledgeIndexStatus(db.collection('knowledgeChunks'))
  res.json({ results, indexStatus: index.status })
})

router.get('/stores/:slug/knowledge', requireUser, requireSeller, async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  ownerOnly(store, req.user)
  const db = await getDb()
  const [sources, index] = await Promise.all([
    listKnowledgeSources(db, store._id.toString()),
    knowledgeIndexStatus(db.collection('knowledgeChunks')),
  ])
  res.json({ sources, indexStatus: index.status })
})

router.get('/stores/:slug/knowledge/:sourceId', requireUser, requireSeller, async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  ownerOnly(store, req.user)
  const db = await getDb()
  res.json(await getKnowledgeSource(db, store._id.toString(), req.params.sourceId))
})

router.post('/stores/:slug/knowledge', requireUser, requireSeller, knowledgeUpload.single('file'), async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  ownerOnly(store, req.user)
  const db = await getDb()
  await ensureKnowledgeIndex(db.collection('knowledgeChunks'))
  const source = await createKnowledgeSource(db, store._id.toString(), req.file, req.body?.title)
  res.status(201).json({ source })
})

router.put('/stores/:slug/knowledge/:sourceId', requireUser, requireSeller, knowledgeUpload.single('file'), async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  ownerOnly(store, req.user)
  const db = await getDb()
  const source = await replaceKnowledgeSource(
    db, store._id.toString(), req.params.sourceId, req.file, req.body?.title,
  )
  res.json({ source })
})

router.patch('/stores/:slug/knowledge/:sourceId/visibility', requireUser, requireSeller, async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  ownerOnly(store, req.user)
  const db = await getDb()
  const source = await setKnowledgeVisibility(
    db, store._id.toString(), req.params.sourceId, req.body?.visibility,
  )
  res.json({ source })
})

router.delete('/stores/:slug/knowledge/:sourceId', requireUser, requireSeller, async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  ownerOnly(store, req.user)
  const db = await getDb()
  res.json(await deleteKnowledgeSource(db, store._id.toString(), req.params.sourceId))
})

router.post('/stores/:slug/chat', requireUser, limitUsage('chat', 20), async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  const question = String(req.body?.question || '').trim()
  assert(question.length >= 2 && question.length <= 1000, 400, 'Question must be 2 to 1000 characters')
  const history = Array.isArray(req.body?.history) ? req.body.history : []
  const languageChoice = String(req.body?.languageChoice || req.body?.voiceLanguageChoice || 'english')
    .trim().toLowerCase()
  assert(['english', 'urdu', 'roman-urdu'].includes(languageChoice), 400, 'Choose English, Urdu, or Roman Urdu')
  const products = req.user.demo ? rankLocalProducts(demoProducts(), question) : []
  const db = req.user.demo ? null : await getDb()

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()
  const send = (event, payload) => {
    if (!res.writableEnded) res.write('event: ' + event + '\ndata: ' + JSON.stringify(payload) + '\n\n')
  }
  if (req.user.demo) send('products', { products: products.map(publicProduct) })
  let emitted = false
  try {
    if (req.user.demo) {
      await streamProductAnswer({
        store, question, history, products,
        onToken: (token) => {
          emitted = true
          send('token', { token })
        },
      })
    } else {
      const result = await runStoreAgent({
        db, store, user: req.user, question, history, languageChoice,
        onToken: (token) => {
          emitted = true
          send('token', { token })
        },
        onTool: (tool) => send('tool', tool),
        onSources: (sources) => send('sources', { sources }),
      })
      await db.collection('chatEvents').insertOne({
        storeId: store._id.toString(),
        productIds: result.sources.filter((source) => source.type === 'product').map((source) => source.id),
        createdAt: new Date(),
      }).catch(() => console.error('Chat event logging unavailable'))
    }
    send('done', { ok: true })
  } catch (error) {
    const message = error instanceof HttpError
      ? error.message
      : 'The AI assistant failed unexpectedly. Please try again.'
    console.error('Chat provider error:', message)
    if (emitted) {
      send('error', { error: message + ' The partial answer may be incomplete.' })
    } else {
      const fallbackProducts = req.user.demo ? products
        : await searchProducts(store._id.toString(), question).catch(() => [])
      if (!req.user.demo) send('products', { products: fallbackProducts.map(publicProduct) })
      const fallback = fallbackProducts.length
        ? 'The AI answer is unavailable. These are the closest catalog products. I cannot verify store policies right now.'
        : 'The AI answer is unavailable. I cannot verify product or store-policy details right now.'
      send('token', { token: fallback })
      send('error', { error: message })
      send('done', { ok: false, fallback: true })
    }
  }
  res.end()
})

router.post('/voice/transcribe', requireUser, limitUsage('voice', 10), upload.single('audio'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Audio file is required')
  const choice = String(req.body?.languageChoice || req.body?.language || '').trim().toLowerCase()
  const result = await transcribeVoice(req.file, choice)
  if (result.usage.costUsd !== null) {
    if (req.user.demo) {
      console.info('Voice transcription cost USD:', result.usage.costUsd)
    } else {
      const db = await getDb()
      await db.collection('voiceUsage').insertOne({
        userId: req.user._id.toString(),
        language: result.language,
        model: result.usage.model,
        costUsd: result.usage.costUsd,
        seconds: result.usage.seconds,
        createdAt: new Date(),
      }).catch(() => console.error('Voice usage logging unavailable'))
    }
  }
  res.json({ text: result.text })
})

router.get('/stores/:slug/insights', requireUser, requireSeller, async (req, res) => {
  const store = await storeBySlug(req.params.slug, req.user)
  ownerOnly(store, req.user)
  const db = await getDb()
  const events = await db.collection('chatEvents').find({ storeId: store._id.toString() })
    .sort({ createdAt: -1 }).limit(500).toArray()
  const counts = new Map()
  for (const event of events) {
    for (const productId of event.productIds || []) {
      counts.set(productId, (counts.get(productId) || 0) + 1)
    }
  }
  const topProducts = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([productId, mentions]) => ({ productId, mentions }))
  res.json({ recentQuestions: events.length, topProducts })
})

app.get('/', (_req, res) => {
  res.json({
    service: 'RetailOne API',
    website: 'http://localhost:3000',
    health: '/api/v1/health',
  })
})

app.use('/api/v1', router)
app.use((error, _req, res, _next) => {
  if (res.headersSent) return res.end()
  const status = error instanceof HttpError ? error.status
    : error.code === 'LIMIT_FILE_SIZE' ? 413 : 500
  if (status === 500) console.error('Server error:', error.name)
  res.status(status).json({
    error: status === 500 ? 'Internal server error' : error.message,
  })
})

const port = Number(process.argv[2]) || 8000
app.listen(port, '127.0.0.1', () => {
  console.log('RetailOne API running on http://127.0.0.1:' + port)
  console.log('Local demo login: ' + (demoEnabled() ? 'enabled' : 'disabled'))
  scheduleIndexing()
  getDb().then((db) => ensureKnowledgeIndex(db.collection('knowledgeChunks')))
    .then((index) => {
      if (index.status === 'unavailable') {
        console.error('Knowledge index unavailable:', index.reason || 'unknown')
      }
    })
    .catch((error) => console.error('Knowledge index unavailable:', String(error?.name || 'Error')))
})
