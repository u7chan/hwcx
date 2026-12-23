import { showMessage } from '../dialog-store'
import { signal } from 'hono/jsx/signal'
import { api } from '../api'

export const authenticated = signal<boolean | null>(null)
export const registered = signal(true)
export const authError = signal('')
export const submittingPin = signal(false)
export const wrongPin = signal(false)
export const newPin = signal('')

export function clearPinError() {
  wrongPin.value = false
  authError.value = ''
}

export async function checkSession(loadBeforeShowing: () => Promise<unknown>) {
  try {
    const response = await api.auth.session.$get()
    const session = await response.json()
    registered.value = session.registered
    if (session.authenticated) await loadBeforeShowing()
    authenticated.value = session.authenticated
  } catch {
    authenticated.value = false
    authError.value = 'BFF に接続できません'
  }
  return authenticated.value
}

function confirmsNewPin(pin: string): boolean {
  if (!newPin.value) {
    newPin.value = pin
    return false
  }
  const matches = pin === newPin.value
  newPin.value = ''
  if (!matches) {
    wrongPin.value = true
    authError.value = 'PINが一致しません。最初から入力してください'
  }
  return matches
}

export async function submitPin(pin: string) {
  if (!registered.value && !confirmsNewPin(pin)) return
  submittingPin.value = true
  try {
    const endpoint = registered.value ? api.auth.login : api.auth.register
    const response = await endpoint.$post({ json: { pin } })
    if (response.ok || response.status === 409) return location.reload()
    wrongPin.value = response.status === 401
    authError.value =
      response.status === 429
        ? '5秒待ってから再試行してください'
        : wrongPin.value
          ? 'PINが違います'
          : 'PINの処理に失敗しました'
  } catch {
    authError.value = 'BFF に接続できません'
  }
  submittingPin.value = false
}

export async function logout() {
  try {
    const response = await api.auth.logout.$post()
    if (response.ok) {
      history.replaceState(null, '', location.pathname)
      return location.reload()
    }
  } catch {}
  showMessage('ログアウトできませんでした')
}
