import { signal } from 'hono/jsx/signal'
import { api } from '../api'

export const systemPrompt = signal<string | null>(null)
export const systemPromptDraft = signal('')
export const systemPromptError = signal('')
export const savingSystemPrompt = signal(false)

export async function loadSystemPrompt() {
  try {
    const response = await api['system-prompt'].$get()
    if (response.ok) systemPrompt.value = (await response.json()).text
  } catch {}
}

export async function startSystemPromptDraft() {
  await loadSystemPrompt()
  systemPromptDraft.value = systemPrompt.value ?? ''
  systemPromptError.value = ''
}

export function editSystemPromptDraft(text: string) {
  systemPromptDraft.value = text
  systemPromptError.value = ''
}

export async function saveSystemPromptDraft() {
  savingSystemPrompt.value = true
  try {
    const response = await api['system-prompt'].$put({ json: { text: systemPromptDraft.value } })
    const result = await response.json()
    if ('error' in result) systemPromptError.value = result.error
    else systemPrompt.value = result.text
  } catch {
    systemPromptError.value = 'システムプロンプトを保存できませんでした'
  }
  savingSystemPrompt.value = false
  return !systemPromptError.value
}
