import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

export function readSettings<T>(path: string, fallback: T): T {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback
}

export function writeSettings(path: string, data: unknown) {
  writeFileSync(path + '.tmp', JSON.stringify(data), { mode: 0o600 })
  renameSync(path + '.tmp', path)
}
