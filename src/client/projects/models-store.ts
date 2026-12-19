import { signal } from 'hono/jsx/signal'
import { api } from '../api'
import type { Catalog } from '../../shared/project'

export const catalog = signal<Catalog | null | undefined>(undefined)
export async function loadModels() {
  catalog.value = undefined
  try {
    const response = await api.models.$get()
    if (!response.ok) throw new Error()
    catalog.value = await response.json()
  } catch {
    catalog.value = null
  }
}
