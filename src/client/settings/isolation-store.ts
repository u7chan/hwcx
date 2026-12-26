import { signal } from 'hono/jsx/signal'
import {
  daysUntilTokenExpiry,
  expiryNoticeDays,
  isLoginExpired,
  type ChatGptLogin,
  type IsolatedProvider,
  type IsolationSettings,
} from '../../shared/isolation'
import { api } from '../api'

export const isolationSettings = signal<IsolationSettings | null>(null)
export const isolationError = signal('')
export const savingIsolation = signal(false)
export const askingConsent = signal<IsolatedProvider | null>(null)
export const tokenDraft = signal('')
export const replacingToken = signal(false)
export const chatGptLoginUrl = signal('')
export const chatGptLoginUnavailable = signal(false)
export const callbackDraft = signal('')
export const loggingInAgain = signal(false)

async function requestSettings(
  request: Promise<{ json: () => Promise<unknown> }>,
  failureMessage: string,
) {
  try {
    const data = (await (await request).json()) as IsolationSettings | { error: string }
    if ('error' in data) isolationError.value = data.error
    else {
      isolationSettings.value = data
      isolationError.value = ''
      return true
    }
  } catch {
    isolationError.value = failureMessage
  }
  return false
}

async function saveSettings(
  request: Promise<{ json: () => Promise<unknown> }>,
  failureMessage: string,
) {
  savingIsolation.value = true
  const saved = await requestSettings(request, failureMessage)
  savingIsolation.value = false
  return saved
}

export function loadIsolation() {
  isolationError.value = ''
  askingConsent.value = null
  return requestSettings(api.isolation.$get(), '隔離モードの設定を取得できませんでした')
}

export async function setIsolationEnabled(provider: IsolatedProvider, enabled: boolean) {
  await saveSettings(
    api.isolation.$put({ json: { provider, enabled } }),
    '隔離モードの設定を保存できませんでした',
  )
  askingConsent.value = null
}

export function askConsent(provider: IsolatedProvider | null) {
  askingConsent.value = provider
}

export function changeTokenDraft(token: string) {
  tokenDraft.value = token
  isolationError.value = ''
}

export function replaceToken() {
  replacingToken.value = true
}

export function openTokenForm() {
  tokenDraft.value = ''
  isolationError.value = ''
  replacingToken.value = false
}

export async function saveToken() {
  const saved = await saveSettings(
    api.isolation.token.$put({ json: { token: tokenDraft.value } }),
    'トークンを保存できませんでした',
  )
  if (saved) openTokenForm()
  return saved
}

export function removeToken() {
  return saveSettings(api.isolation.token.$delete(), 'トークンを削除できませんでした')
}

export function changeCallbackDraft(address: string) {
  callbackDraft.value = address
  isolationError.value = ''
}

export async function openChatGptLogin() {
  callbackDraft.value = ''
  isolationError.value = ''
  loggingInAgain.value = false
  if (!isolationSettings.value && !(await loadIsolation())) return
  const login = isolationSettings.value?.codex.login
  if (!login || isLoginExpired(login)) await startChatGptLogin()
}

export function retryChatGptLogin() {
  isolationError.value = ''
  return startChatGptLogin()
}

export function logInAgain() {
  loggingInAgain.value = true
  return startChatGptLogin()
}

async function startChatGptLogin() {
  chatGptLoginUrl.value = ''
  chatGptLoginUnavailable.value = false
  try {
    const response = await api.isolation.chatgpt.login.$post()
    if (!response.ok) throw new Error('Login did not start')
    chatGptLoginUrl.value = (await response.json()).url
  } catch {
    chatGptLoginUnavailable.value = true
    isolationError.value = 'ChatGPT のログインを始められませんでした'
  }
}

export async function finishChatGptLogin() {
  const loggedIn = await saveSettings(
    api.isolation.chatgpt.$put({ json: { callbackUrl: callbackDraft.value } }),
    'ChatGPT にログインできませんでした',
  )
  await (loggedIn ? openChatGptLogin() : startChatGptLogin())
  return loggedIn
}

export async function logOutOfChatGpt() {
  savingIsolation.value = true
  try {
    const response = await api.isolation.chatgpt.$delete()
    if (!response.ok) throw new Error('Logout failed')
    const { revoked, ...settings } = await response.json()
    isolationSettings.value = settings
    await openChatGptLogin()
    if (!revoked)
      isolationError.value =
        'ログアウトしましたが、ChatGPT 側の接続を解除できませんでした。ChatGPT の設定で、HWCX の接続を解除してください'
  } catch {
    isolationError.value = 'ChatGPT からログアウトできませんでした'
  }
  savingIsolation.value = false
}

type Notice = { text: string; tone: 'ok' | 'warning' | 'danger' }

export function tokenNotice(registeredAt: number | undefined): Notice {
  if (!registeredAt) return { text: '未登録', tone: 'warning' }
  const days = daysUntilTokenExpiry(registeredAt)
  if (days < 0) return { text: '期限切れの可能性', tone: 'danger' }
  if (days <= expiryNoticeDays) return { text: `あと ${days} 日`, tone: 'warning' }
  return { text: '登録済み', tone: 'ok' }
}

export function loginNotice(login: ChatGptLogin | undefined): Notice {
  if (!login) return { text: '未ログイン', tone: 'warning' }
  if (isLoginExpired(login)) return { text: '期限切れ', tone: 'danger' }
  return { text: 'ログイン済み', tone: 'ok' }
}
