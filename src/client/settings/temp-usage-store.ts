import { signal } from 'hono/jsx/signal'
import type { TempUsage } from '../../shared/temp-usage'
import { api } from '../api'

export const tempUsage = signal<TempUsage | null>(null)

export async function loadTempUsage() {
  try {
    const response = await api['temp-usage'].$get()
    tempUsage.value = response.ok ? await response.json() : null
  } catch {
    tempUsage.value = null
  }
}
