import { signal } from 'hono/jsx/signal'
import type { LastChoices } from '../../shared/app-settings'
import { api } from '../api'

let lastChoices: LastChoices = {}
let previousSave: Promise<unknown> = Promise.resolve()

export const lastChoicesLoaded = signal(false)
export const unsavedChoices = signal<LastChoices>({})

export async function loadLastChoices() {
  const choicesBeforeLoad = lastChoices
  try {
    await previousSave
    const response = await api['last-choices'].$get()
    if (!response.ok) return
    const savedChoices = await response.json()
    if (lastChoices !== choicesBeforeLoad) return
    lastChoices = { ...savedChoices, ...unsavedChoices.value }
    lastChoicesLoaded.value = true
  } catch {}
}

export function watchLastChoices() {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void loadLastChoices()
  })
}

export function readLastChoice(key: string) {
  return lastChoices[key] ?? ''
}

export function saveLastChoice(key: string, value: string) {
  lastChoices = { ...lastChoices, [key]: value }
  previousSave = previousSave.then(async () => {
    const saved = await api['last-choices'].$put({ json: { key, value } }).then(
      ({ ok }) => ok,
      () => false,
    )
    const { [key]: _replaced, ...others } = unsavedChoices.value
    unsavedChoices.value = saved ? others : { ...others, [key]: value }
  })
}
