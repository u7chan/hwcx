import { rmSync } from 'node:fs'
import { clearSubscriptions } from '../notifications/subscriptions'
import { authDir } from './credentials'

export function clearPin(dir: string) {
  rmSync(`${dir}/auth.json`, { force: true })
  clearSubscriptions(dir)
}

if (import.meta.main) {
  clearPin(authDir)
  console.log('PINは未登録です。ブラウザで新しいPINを登録してください。')
}
