import { randomBytes, createHash, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { ObjectId } from 'mongodb'
import { getDb } from './db.js'
import { HttpError } from './errors.js'

const scrypt = promisify(scryptCallback)
const cookieName = 'retailone_session'
const sessionAgeMs = 7 * 24 * 60 * 60 * 1000
const demoSessions = new Map()
const demoAccountUrl = new URL('../.demo-account.json', import.meta.url)

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex')
}

function sessionCookie(req) {
  const pair = (req.headers.cookie || '').split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(cookieName + '='))
  return pair ? decodeURIComponent(pair.slice(cookieName.length + 1)) : null
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  }
}

export function demoEnabled() {
  return process.env.NODE_ENV === 'development' ||
    (process.env.NODE_ENV !== 'production' && process.env.npm_lifecycle_event === 'dev')
}

export async function demoUserForLogin(email, password) {
  if (!demoEnabled()) return { matched: false }
  let account
  try {
    account = JSON.parse(await readFile(demoAccountUrl, 'utf8'))
  } catch {
    return { matched: false }
  }
  if (email !== account.email) return { matched: false }
  const valid = await verifyPassword(password, account.passwordHash)
  return {
    matched: true,
    user: valid ? {
      _id: 'demo-customer',
      email: account.email,
      role: 'customer',
      createdAt: account.createdAt,
      demo: true,
    } : null,
  }
}

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const derived = await scrypt(password, salt, 64)
  return 'scrypt$' + salt + '$' + derived.toString('hex')
}

export async function verifyPassword(password, stored) {
  const [method, salt, expectedHex] = String(stored || '').split('$')
  if (method !== 'scrypt' || !salt || !expectedHex) return false
  const expected = Buffer.from(expectedHex, 'hex')
  if (expected.length !== 64) return false
  const actual = await scrypt(password, salt, expected.length)
  return timingSafeEqual(expected, actual)
}

export function publicUser(user) {
  return {
    id: user._id.toString(),
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
    demo: Boolean(user.demo),
  }
}

export async function createSession(_req, res, user) {
  const token = (user.demo ? 'demo_' : '') + randomBytes(32).toString('base64url')
  const hash = tokenHash(token)
  const expiresAt = new Date(Date.now() + sessionAgeMs)
  if (user.demo) {
    demoSessions.set(hash, { user, expiresAt })
  } else {
    const db = await getDb()
    await db.collection('sessions').insertOne({
      tokenHash: hash,
      userId: user._id.toString(),
      expiresAt,
    })
  }
  res.cookie(cookieName, token, {
    ...cookieOptions(),
    maxAge: sessionAgeMs,
  })
}

export async function currentUser(req) {
  const token = sessionCookie(req)
  if (!token) return null
  if (token.startsWith('demo_')) {
    if (!demoEnabled()) return null
    const hash = tokenHash(token)
    const session = demoSessions.get(hash)
    if (!session || session.expiresAt <= new Date()) {
      demoSessions.delete(hash)
      return null
    }
    return session.user
  }
  const db = await getDb()
  const session = await db.collection('sessions').findOne({
    tokenHash: tokenHash(token),
    expiresAt: { $gt: new Date() },
  })
  if (!session || !ObjectId.isValid(session.userId)) return null
  return db.collection('users').findOne({ _id: new ObjectId(session.userId) })
}

export async function requireUser(req, _res, next) {
  try {
    const user = await currentUser(req)
    if (!user) throw new HttpError(401, 'Please sign in')
    req.user = user
    next()
  } catch (error) {
    next(error)
  }
}

export function requireSeller(req, _res, next) {
  if (req.user?.role !== 'seller') return next(new HttpError(403, 'Seller access required'))
  next()
}

export async function endSession(req, res) {
  const token = sessionCookie(req)
  if (token?.startsWith('demo_')) {
    demoSessions.delete(tokenHash(token))
  } else if (token) {
    const db = await getDb()
    await db.collection('sessions').deleteOne({ tokenHash: tokenHash(token) })
  }
  res.clearCookie(cookieName, cookieOptions())
}
