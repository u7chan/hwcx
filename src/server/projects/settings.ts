import { renameSync, writeFileSync } from 'node:fs'
export function writeSettings(path: string, data: unknown) {
  writeFileSync(path + '.tmp', JSON.stringify(data), { mode: 0o600 })
  renameSync(path + '.tmp', path)
}
