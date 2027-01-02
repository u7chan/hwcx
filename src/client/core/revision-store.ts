import { signal } from 'hono/jsx/signal'
import { api } from '../api'

export const pageRevision = document.documentElement.dataset.revision ?? ''
export const reloadHeld = signal(false)

let hasUnsavedEdits = () => false

export function holdReloadWhen(check: () => boolean) {
  hasUnsavedEdits = check
}

export async function reloadIfRevisionChanged() {
  try {
    const response = await api.revision.$get()
    if (!response.ok || (await response.json()).revision === pageRevision) return
    if (hasUnsavedEdits()) reloadHeld.value = true
    else location.reload()
  } catch {}
}

export function dismissHeldReload() {
  reloadHeld.value = false
}
