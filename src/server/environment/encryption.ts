import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readSettings, writeSettings } from '../settings'

const algorithm = 'aes-256-gcm'
const keyBytes = 32
const nonceBytes = 12
const tagBytes = 16

const keyFile = (dir: string) => dir + '/environment-key.json'

function storedKey(dir: string) {
  return Buffer.from(readSettings(keyFile(dir), ''), 'base64')
}

function createKey(dir: string) {
  const key = randomBytes(keyBytes)
  writeSettings(keyFile(dir), key.toString('base64'))
  return key
}

export function encrypt(dir: string, value: string) {
  const stored = storedKey(dir)
  const nonce = randomBytes(nonceBytes)
  const cipher = createCipheriv(algorithm, stored.length ? stored : createKey(dir), nonce)
  const encrypted = [cipher.update(value, 'utf8'), cipher.final()]
  return Buffer.concat([nonce, cipher.getAuthTag(), ...encrypted]).toString('base64')
}

export function decrypt(dir: string, value: string) {
  try {
    const data = Buffer.from(value, 'base64')
    const contentStart = nonceBytes + tagBytes
    const decipher = createDecipheriv(algorithm, storedKey(dir), data.subarray(0, nonceBytes), {
      authTagLength: tagBytes,
    })
    decipher.setAuthTag(data.subarray(nonceBytes, contentStart))
    return decipher.update(data.subarray(contentStart), undefined, 'utf8') + decipher.final('utf8')
  } catch {
    return null
  }
}
