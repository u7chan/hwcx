import { rmSync } from 'node:fs'
import { generateVAPIDKeys, type VapidKeys } from 'web-push'
import type { PushRegistration } from '../../shared/notifications'
import { readSettings, writeSettings } from '../settings'

export type DeviceSubscription = PushRegistration & { sessionId: string; expires: number }

const keysFile = (dir: string) => dir + '/push-keys.json'
const subscriptionsFile = (dir: string) => dir + '/push-subscriptions.json'

export function pushKeys(dir: string) {
  const saved = readSettings<VapidKeys | null>(keysFile(dir), null)
  if (saved) return saved
  const created = generateVAPIDKeys()
  writeSettings(keysFile(dir), created)
  return created
}

export function activeSubscriptions(dir: string) {
  return readSettings<DeviceSubscription[]>(subscriptionsFile(dir), []).filter(
    ({ expires }) => expires > Date.now(),
  )
}

export function saveSubscription(dir: string, added: DeviceSubscription) {
  const others = activeSubscriptions(dir).filter(
    ({ sessionId, endpoint }) => sessionId !== added.sessionId && endpoint !== added.endpoint,
  )
  writeSettings(subscriptionsFile(dir), [...others, added])
}

export function removeSubscription(dir: string, key: 'sessionId' | 'endpoint', value: string) {
  const saved = activeSubscriptions(dir)
  const remaining = saved.filter((subscription) => subscription[key] !== value)
  if (remaining.length !== saved.length) writeSettings(subscriptionsFile(dir), remaining)
}

export function clearSubscriptions(dir: string) {
  rmSync(subscriptionsFile(dir), { force: true })
}
