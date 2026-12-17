import { signal } from 'hono/jsx/signal'
import type { SelfRestartSettings } from '../../shared/self-restart'
import { api } from '../api'
import { showCommandFailure, showMessage } from '../dialog-store'

const reconnectDelayMs = 1000

export const selfRestartSettings = signal<SelfRestartSettings | null>(null)
export const selfRestartDraft = signal<SelfRestartSettings>({
  command: '',
  projectId: '',
  afterPull: false,
})
export const selfRestartDraftError = signal('')
export const savingSelfRestart = signal(false)
export const selfRestarting = signal(false)

export async function loadSelfRestartSettings() {
  try {
    const response = await api['self-restart'].$get()
    if (response.ok) selfRestartSettings.value = await response.json()
  } catch {}
}

export function startSelfRestartDraft() {
  if (selfRestartSettings.value) selfRestartDraft.value = selfRestartSettings.value
  selfRestartDraftError.value = ''
}

export function editSelfRestartDraft(changes: Partial<SelfRestartSettings>) {
  selfRestartDraft.value = { ...selfRestartDraft.value, ...changes }
  selfRestartDraftError.value = ''
}

export async function saveSelfRestartDraft() {
  savingSelfRestart.value = true
  try {
    const response = await api['self-restart'].$put({ json: selfRestartDraft.value })
    const result = await response.json()
    if ('error' in result) selfRestartDraftError.value = result.error
    else selfRestartSettings.value = result
  } catch {
    selfRestartDraftError.value = '再起動の設定を保存できませんでした'
  }
  savingSelfRestart.value = false
  return !selfRestartDraftError.value
}

export async function watchSelfRestart() {
  selfRestarting.value = true
  try {
    const response = await api['self-restart'].failure.$get()
    if (response.ok) {
      const { failure } = await response.json()
      if (failure) showCommandFailure(failure.message, failure.errorTail)
    }
    selfRestarting.value = false
  } catch {
    setTimeout(watchSelfRestart, reconnectDelayMs)
  }
}

export async function restartNow() {
  selfRestarting.value = true
  try {
    const response = await api['self-restart'].$post()
    const result = await response.json()
    if (!('error' in result)) return watchSelfRestart()
    showMessage(result.error)
  } catch {
    showMessage('再起動を開始できませんでした')
  }
  selfRestarting.value = false
}
