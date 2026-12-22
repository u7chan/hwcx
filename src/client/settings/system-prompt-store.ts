import { computed, signal } from 'hono/jsx/signal'
import { api } from '../api'

export const systemPrompt = signal<string | null>(null)
const editedSystemPrompt = signal<string | null>(null)
export const systemPromptDraft = computed(
  () => editedSystemPrompt.value ?? systemPrompt.value ?? '',
)
export const hasUnsavedSystemPrompt = computed(
  () => systemPrompt.value !== null && systemPromptDraft.value !== systemPrompt.value,
)
export const systemPromptError = signal('')
export const savingSystemPrompt = signal(false)

export async function loadSystemPrompt() {
  try {
    const response = await api['system-prompt'].$get()
    if (response.ok) systemPrompt.value = (await response.json()).text
  } catch {}
}

export function discardSystemPromptChanges() {
  editedSystemPrompt.value = null
  systemPromptError.value = ''
}

export function editSystemPrompt(text: string) {
  editedSystemPrompt.value = text
  systemPromptError.value = ''
}

export async function saveSystemPrompt() {
  if (savingSystemPrompt.value) return false
  savingSystemPrompt.value = true
  try {
    const response = await api['system-prompt'].$put({ json: { text: systemPromptDraft.value } })
    const result = await response.json()
    if ('error' in result) systemPromptError.value = result.error
    else {
      systemPrompt.value = result.text
      discardSystemPromptChanges()
    }
  } catch {
    systemPromptError.value = 'システムプロンプトを保存できませんでした'
  }
  savingSystemPrompt.value = false
  return !systemPromptError.value
}
