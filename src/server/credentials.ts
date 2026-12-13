import { randomBytes, randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'

export type Credentials = { pin: string; secret: string }
export const pinPattern = /^\d{6}$/

export function loadCredentials(): Credentials {
  const dir = `${homedir()}/.local/state/orc`
  const path = `${dir}/auth.json`
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!existsSync(path)) {
    const pin = String(randomInt(1000000)).padStart(6, '0')
    const secret = randomBytes(32).toString('hex')
    writeFileSync(path, JSON.stringify({ pin, secret }), { flag: 'wx', mode: 0o600 })
  }
  const data = JSON.parse(readFileSync(path, 'utf8'))
  if (
    typeof data?.pin !== 'string' ||
    !pinPattern.test(data.pin) ||
    typeof data.secret !== 'string' ||
    !/^[a-f0-9]{64}$/.test(data.secret)
  ) {
    throw new Error(`Invalid credentials in ${path}`)
  }
  return data
}

if (import.meta.main) console.log(loadCredentials().pin)
