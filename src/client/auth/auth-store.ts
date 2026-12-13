import { signal } from 'hono/jsx/signal'
import { api } from '../api'

export const authenticated = signal<boolean | null>(null)
export const authError = signal('')

export async function checkSession() {
  try {
    const response = await api.auth.session.$get()
    authenticated.value = (await response.json()).authenticated
  } catch {
    authenticated.value = false
    authError.value = 'BFF に接続できません'
  }
  return authenticated.value
}

export async function login(pin: string) {
  try {
    const response = await api.auth.login.$post({ json: { pin } })
    if (response.ok) return location.reload()
    authError.value = response.status === 429 ? '5秒待ってから再試行してください' : 'PINが違います'
  } catch {
    authError.value = 'BFF に接続できません'
  }
}

export async function logout() {
  try {
    const response = await api.auth.logout.$post()
    if (response.ok) return location.reload()
  } catch {
    // Keep the current session visible if logout failed.
  }
  alert('ログアウトできませんでした')
}
