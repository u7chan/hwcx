import { rmSync } from 'node:fs'
import { authDir } from './credentials'

export function clearPin(dir: string) {
  rmSync(`${dir}/auth.json`, { force: true })
}

if (import.meta.main) {
  clearPin(authDir)
  console.log('PINは未登録です。ブラウザで新しいPINを登録してください。')
}
