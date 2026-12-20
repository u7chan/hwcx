import { signal } from 'hono/jsx/signal'
import { api } from '../api'
import { showMessage } from '../dialog-store'

export const autoStartAgents = signal<boolean | null>(null)
export const savingAutoStart = signal(false)

export async function loadStartupSettings() {
  try {
    const response = await api.settings.$get()
    if (response.ok) autoStartAgents.value = (await response.json()).autoStartAgents
  } catch {}
}

export async function setAutoStartAgents(enabled: boolean) {
  const previous = autoStartAgents.value
  if (previous === null || savingAutoStart.value) return
  autoStartAgents.value = enabled
  savingAutoStart.value = true
  try {
    const response = await api.settings.$put({ json: { autoStartAgents: enabled } })
    const data = await response.json()
    if ('autoStartAgents' in data) autoStartAgents.value = data.autoStartAgents
    else {
      autoStartAgents.value = previous
      showMessage(data.error)
    }
  } catch {
    autoStartAgents.value = previous
    showMessage('設定を保存できませんでした')
  }
  savingAutoStart.value = false
}
