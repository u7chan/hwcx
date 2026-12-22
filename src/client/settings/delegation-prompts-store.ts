import { computed, signal } from 'hono/jsx/signal'
import type { DelegationPrompt, DelegationPromptInput } from '../../shared/delegation'
import { api } from '../api'

type EditedPrompt = DelegationPromptInput & { id?: string }

export const delegationPrompts = signal<DelegationPrompt[] | null>(null)
export const delegationPromptsError = signal('')
export const savingDelegationPrompt = signal(false)
export const openedDelegationPrompt = signal<EditedPrompt | null>(null)
export const delegationPromptDraft = signal<DelegationPromptInput>({ name: '', text: '' })
export const hasUnsavedDelegationPrompt = computed(() => {
  const opened = openedDelegationPrompt.value
  const { name, text } = delegationPromptDraft.value
  return !!opened && (opened.name !== name || opened.text !== text)
})

async function requestPrompts(
  request: Promise<{ json: () => Promise<{ prompts: DelegationPrompt[] } | { error: string }> }>,
  failureMessage: string,
) {
  try {
    const result = await (await request).json()
    if ('prompts' in result) {
      delegationPrompts.value = result.prompts
      delegationPromptsError.value = ''
      return true
    }
    delegationPromptsError.value = result.error
  } catch {
    delegationPromptsError.value = failureMessage
  }
  return false
}

export function loadDelegationPrompts() {
  return requestPrompts(api['delegation-prompts'].$get(), '依頼の一覧を取得できませんでした')
}

export function openDelegationPrompt(prompt: EditedPrompt = { name: '', text: '' }) {
  openedDelegationPrompt.value = prompt
  discardDelegationPromptChanges()
}

export function discardDelegationPromptChanges() {
  const { name, text } = openedDelegationPrompt.value ?? { name: '', text: '' }
  delegationPromptDraft.value = { name, text }
  delegationPromptsError.value = ''
}

export function editDelegationPrompt(changes: Partial<DelegationPromptInput>) {
  delegationPromptDraft.value = { ...delegationPromptDraft.value, ...changes }
  delegationPromptsError.value = ''
}

export async function saveDelegationPrompt() {
  const opened = openedDelegationPrompt.value
  if (!opened || savingDelegationPrompt.value) return false
  savingDelegationPrompt.value = true
  const json = delegationPromptDraft.value
  const saved = await requestPrompts(
    opened.id
      ? api['delegation-prompts'][':id'].$put({ param: { id: opened.id }, json })
      : api['delegation-prompts'].$post({ json }),
    '依頼を保存できませんでした',
  )
  if (saved) openedDelegationPrompt.value = { id: opened.id, ...json }
  savingDelegationPrompt.value = false
  return saved
}

export async function removeDelegationPrompt(id: string) {
  if (savingDelegationPrompt.value) return false
  savingDelegationPrompt.value = true
  const removed = await requestPrompts(
    api['delegation-prompts'][':id'].$delete({ param: { id } }),
    '依頼を削除できませんでした',
  )
  if (removed) discardDelegationPromptChanges()
  savingDelegationPrompt.value = false
  return removed
}
