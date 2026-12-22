import { computed, signal } from 'hono/jsx/signal'
import type { RestartFailure, SelfRestartSettings } from '../../shared/self-restart'
import { api } from '../api'
import { showCommandFailure } from '../dialog-store'
import { loadModels } from '../projects/models-store'
import { settingsPage } from './settings-page-store'

const reconnectDelayMs = 1000

export const selfRestartSettings = signal<SelfRestartSettings | null>(null)
const selfRestartChanges = signal<Partial<SelfRestartSettings>>({})
export const selfRestartDraft = computed<SelfRestartSettings>(() => ({
  command: '',
  projectId: '',
  afterPull: false,
  ...selfRestartSettings.value,
  ...selfRestartChanges.value,
}))
export const selfRestartDraftError = signal('')
export const savingSelfRestart = signal(false)
export const selfRestarting = signal(false)
export const selfRestartFailure = signal<RestartFailure | null>(null)

export const hasUnsavedSelfRestart = computed(() => {
  const saved = selfRestartSettings.value
  const draft = selfRestartDraft.value
  return (
    !!saved &&
    (draft.command !== saved.command ||
      draft.projectId !== saved.projectId ||
      draft.afterPull !== saved.afterPull)
  )
})

function reportFailure(failure: RestartFailure) {
  selfRestartFailure.value = failure
  if (settingsPage.value !== 'top') showCommandFailure(failure.message, failure.errorTail)
}

export async function loadSelfRestartSettings() {
  try {
    const response = await api['self-restart'].$get()
    if (response.ok) selfRestartSettings.value = await response.json()
  } catch {}
}

export function discardSelfRestartChanges() {
  selfRestartChanges.value = {}
  selfRestartDraftError.value = ''
}

export function editSelfRestart(changes: Partial<SelfRestartSettings>) {
  selfRestartChanges.value = { ...selfRestartChanges.value, ...changes }
  selfRestartDraftError.value = ''
}

export async function saveSelfRestart() {
  if (savingSelfRestart.value) return false
  savingSelfRestart.value = true
  try {
    const response = await api['self-restart'].$put({ json: selfRestartDraft.value })
    const result = await response.json()
    if ('error' in result) selfRestartDraftError.value = result.error
    else {
      selfRestartSettings.value = result
      discardSelfRestartChanges()
      selfRestartFailure.value = null
    }
  } catch {
    selfRestartDraftError.value = '再起動の設定を保存できませんでした'
  }
  savingSelfRestart.value = false
  return !selfRestartDraftError.value
}

export async function watchSelfRestart() {
  selfRestarting.value = true
  selfRestartFailure.value = null
  for (;;) {
    try {
      const response = await api['self-restart'].failure.$get()
      if (response.ok) {
        const { failure } = await response.json()
        if (failure) reportFailure(failure)
      }
      selfRestarting.value = false
      if (selfRestartFailure.value) return false
      void loadModels()
      return true
    } catch {
      await new Promise((resume) => setTimeout(resume, reconnectDelayMs))
    }
  }
}

export async function restartNow() {
  selfRestarting.value = true
  selfRestartFailure.value = null
  try {
    const response = await api['self-restart'].$post()
    const result = await response.json()
    if (!('error' in result)) return await watchSelfRestart()
    reportFailure({ message: result.error, errorTail: '' })
  } catch {
    reportFailure({ message: '再起動を開始できませんでした', errorTail: '' })
  }
  selfRestarting.value = false
  return false
}
