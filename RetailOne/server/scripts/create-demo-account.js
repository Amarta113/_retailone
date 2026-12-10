import { writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { hashPassword } from '../lib/auth.js'

const lines = await new Promise((resolve) => {
  const input = createInterface({ input: process.stdin, terminal: false })
  const values = []
  input.on('line', (line) => {
    values.push(line)
    if (values.length === 2) {
      input.close()
      process.stdin.pause()
      resolve(values)
    }
  })
})
const email = String(lines[0] || '').trim().toLowerCase()
const password = String(lines[1] || '')
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 10) {
  throw new Error('Provide an email and a password of at least 10 characters on separate input lines')
}
const account = {
  email,
  passwordHash: await hashPassword(password),
  createdAt: new Date().toISOString(),
}
await writeFile(new URL('../.demo-account.json', import.meta.url), JSON.stringify(account, null, 2) + '\n', { mode: 0o600 })
console.log('Local demo account created')
