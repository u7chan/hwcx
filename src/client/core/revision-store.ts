import { api } from '../api'

export const pageRevision = document.documentElement.dataset.revision ?? ''

export async function reloadIfRevisionChanged() {
  try {
    const response = await api.revision.$get()
    if (response.ok && (await response.json()).revision !== pageRevision) location.reload()
  } catch {}
}
