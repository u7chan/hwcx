import { computed, signal } from 'hono/jsx/signal'
import {
  builtInPrompts,
  type DelegationPrompt,
  type DelegationPromptInput,
} from '../../shared/delegation'
import { api } from '../api'
import { inOrder } from '../projects/projects-store'

const emptyPrompt: DelegationPromptInput = {
  name: '',
  text: '',
  sourceInstruction: '',
  icon: 'message',
  acceptsMessage: true,
}

type EditedPrompt = DelegationPromptInput & { id?: string }

export const delegationPrompts = signal<DelegationPrompt[] | null>(null)
export const delegationPromptsError = signal('')
export const savingDelegationPrompt = signal(false)
export const openedDelegationPrompt = signal<EditedPrompt | null>(null)
export const delegationPromptDraft = signal(emptyPrompt)
export const hasUnsavedDelegationPrompt = computed(() => {
  const opened = openedDelegationPrompt.value
  return !!opened && !hasSameContent(opened, delegationPromptDraft.value)
})
export const initialPrompt = computed(() =>
  builtInPrompts.find(({ id }) => id === openedDelegationPrompt.value?.id),
)
export const isInitialPrompt = computed(
  () => !!initialPrompt.value && hasSameContent(initialPrompt.value, delegationPromptDraft.value),
)

function hasSameContent(left: DelegationPromptInput, right: DelegationPromptInput) {
  return (['name', 'text', 'sourceInstruction', 'icon', 'acceptsMessage'] as const).every(
    (key) => left[key] === right[key],
  )
}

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

function showInOrder(ids: string[]) {
  delegationPrompts.value = inOrder(delegationPrompts.value ?? [], ids)
}

async function saveOrder(ids: string[]) {
  delegationPromptsError.value = ''
  try {
    const response = await api['delegation-prompts'].order.$put({ json: { ids } })
    if (response.ok) return true
    delegationPromptsError.value = (await response.json()).error
  } catch {
    delegationPromptsError.value = '並び順を保存できませんでした'
  }
  return false
}

let requestedOrder: string[] | null = null

export async function reorderDelegationPrompts(ids: string[]) {
  let savedOrder = delegationPrompts.value?.map(({ id }) => id) ?? []
  const alreadySaving = !!requestedOrder
  requestedOrder = ids
  showInOrder(ids)
  if (alreadySaving) return
  let savingOrder: string[]
  let saved: boolean
  do {
    savingOrder = requestedOrder
    saved = await saveOrder(savingOrder)
    if (saved) savedOrder = savingOrder
  } while (requestedOrder !== savingOrder)
  requestedOrder = null
  if (!saved) showInOrder(savedOrder)
}

export function openDelegationPrompt(prompt: EditedPrompt = emptyPrompt) {
  openedDelegationPrompt.value = prompt
  discardDelegationPromptChanges()
}

export function discardDelegationPromptChanges() {
  const { name, text, sourceInstruction, icon, acceptsMessage } =
    openedDelegationPrompt.value ?? emptyPrompt
  delegationPromptDraft.value = { name, text, sourceInstruction, icon, acceptsMessage }
  delegationPromptsError.value = ''
}

export function editDelegationPrompt(changes: Partial<DelegationPromptInput>) {
  delegationPromptDraft.value = { ...delegationPromptDraft.value, ...changes }
  delegationPromptsError.value = ''
}

export function restoreInitialPrompt() {
  if (!initialPrompt.value) return
  const { name, text, sourceInstruction, icon, acceptsMessage } = initialPrompt.value
  editDelegationPrompt({ name, text, sourceInstruction, icon, acceptsMessage })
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
