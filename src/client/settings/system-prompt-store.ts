import { computed, signal } from 'hono/jsx/signal'
import type { SystemPromptSettings } from '../../shared/system-prompt'
import { api } from '../api'

export const systemPrompt = signal<SystemPromptSettings | null>(null)
export const systemPromptEnvironment = signal<string | null>(null)
const systemPromptChanges = signal<Partial<SystemPromptSettings>>({})
export const systemPromptDraft = computed<SystemPromptSettings>(() => ({
  text: '',
  includeEnvironment: true,
  ...systemPrompt.value,
  ...systemPromptChanges.value,
}))
export const hasUnsavedSystemPrompt = computed(() => {
  const saved = systemPrompt.value
  const draft = systemPromptDraft.value
  return (
    !!saved && (draft.text !== saved.text || draft.includeEnvironment !== saved.includeEnvironment)
  )
})
export const systemPromptError = signal('')
export const savingSystemPrompt = signal(false)

export async function loadSystemPrompt() {
  try {
    const response = await api['system-prompt'].$get()
    if (!response.ok) return
    const { environment, ...settings } = await response.json()
    systemPrompt.value = settings
    systemPromptEnvironment.value = environment
  } catch {}
}

export function discardSystemPromptChanges() {
  systemPromptChanges.value = {}
  systemPromptError.value = ''
}

export function editSystemPrompt(changes: Partial<SystemPromptSettings>) {
  systemPromptChanges.value = { ...systemPromptChanges.value, ...changes }
  systemPromptError.value = ''
}

export async function saveSystemPrompt() {
  if (savingSystemPrompt.value) return false
  savingSystemPrompt.value = true
  try {
    const response = await api['system-prompt'].$put({ json: systemPromptDraft.value })
    const result = await response.json()
    if ('error' in result) systemPromptError.value = result.error
    else {
      systemPrompt.value = result
      discardSystemPromptChanges()
    }
  } catch {
    systemPromptError.value = 'システムプロンプトを保存できませんでした'
  }
  savingSystemPrompt.value = false
  return !systemPromptError.value
}
