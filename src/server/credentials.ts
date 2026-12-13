import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'

export type Credentials = { pin: string; secret: string }
export const pinPattern = /^\d{6}$/

export const authDir = `${homedir()}/.local/state/hwcx`

export function registerPin(dir: string, pin: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const secret = randomBytes(32).toString('hex')
  try {
    writeFileSync(`${dir}/auth.json`, JSON.stringify({ pin, secret }), { flag: 'wx', mode: 0o600 })
    return secret
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null
    throw error
  }
}

export function loadCredentials(dir: string): Credentials | null {
  const path = `${dir}/auth.json`
  if (!existsSync(path)) return null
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

if (import.meta.main) console.log(loadCredentials(authDir)?.pin ?? 'PIN未登録')
