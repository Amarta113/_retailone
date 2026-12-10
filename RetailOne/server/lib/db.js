import { MongoClient } from 'mongodb'
import dotenv from 'dotenv'
import dns from "dns";
import { fileURLToPath } from 'node:url'

dns.setServers(["1.1.1.1", "8.8.8.8"]);

dotenv.config({
  path: fileURLToPath(new URL('../../.env', import.meta.url)),
  quiet: true,
})

let databasePromise

function connectionDetails() {
  let raw = process.env.MONGODB_URI?.trim()
  if (!raw) throw new Error('MONGODB_URI is missing from the root .env file')

  const username = process.env.MONGODB_USERNAME || ''
  const password = process.env.MONGODB_PASSWORD || ''
  raw = raw.replace(/<username>/gi, encodeURIComponent(username))
    .replace(/<password>/gi, encodeURIComponent(password))

  const parsed = new URL(raw)
  if (!parsed.username && username) parsed.username = username
  if (!parsed.password && password) parsed.password = password
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, '')) || 'retailone'
  return { uri: parsed.toString(), name }
}

async function connect() {
  const { uri, name } = connectionDetails()
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 })
  await client.connect()
  const db = client.db(name)
  await Promise.all([
    db.collection('users').createIndex({ email: 1 }, { unique: true }),
    db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection('stores').createIndex({ slug: 1 }, { unique: true }),
    db.collection('products').createIndex({ storeId: 1, productId: 1 }, { unique: true }),
    db.collection('products').createIndex({ storeId: 1, category: 1 }),
    db.collection('chatEvents').createIndex({ storeId: 1, createdAt: -1 }),
    db.collection('knowledgeSources').createIndex({ storeId: 1, sourceId: 1 }, { unique: true }),
    db.collection('knowledgeChunks').createIndex(
      { storeId: 1, sourceId: 1, revisionId: 1, chunkIndex: 1 },
      { unique: true },
    ),
    db.collection('knowledgeChunks').createIndex({ storeId: 1, visibility: 1, sourceId: 1 }),
  ])
  return db
}

export async function getDb() {
  if (!databasePromise) {
    databasePromise = connect().catch((error) => {
      databasePromise = undefined
      throw error
    })
  }
  return databasePromise
}
