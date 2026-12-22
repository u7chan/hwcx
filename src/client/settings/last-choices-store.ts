import type { LastChoices } from '../../shared/app-settings'
import { api } from '../api'

let lastChoices: LastChoices = {}
let previousSave: Promise<unknown> = Promise.resolve()

export async function loadLastChoices() {
  try {
    const response = await api['last-choices'].$get()
    if (response.ok) lastChoices = await response.json()
  } catch {}
}

export function readLastChoice(key: string) {
  return lastChoices[key] ?? ''
}

export function saveLastChoice(key: string, value: string) {
  lastChoices = { ...lastChoices, [key]: value }
  previousSave = previousSave
    .then(() => api['last-choices'].$put({ json: { key, value } }))
    .catch(() => undefined)
}
