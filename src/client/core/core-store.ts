import { signal } from 'hono/jsx/signal'
import { api } from '../api'

export const coreStatus = signal('確認中…')

export async function loadCoreStatus() {
  try {
    const response = await api.core.$get()
    const data = await response.json()
    coreStatus.value = 'error' in data ? data.error : `${data.name} (v${data.version})`
  } catch {
    coreStatus.value = 'BFF に接続できません'
  }
}
