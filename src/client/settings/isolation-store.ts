import { signal } from 'hono/jsx/signal'
import {
  daysUntilTokenExpiry,
  expiryNoticeDays,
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

type Notice = { text: string; tone: 'ok' | 'warning' | 'danger' }

export function tokenNotice(registeredAt: number | undefined): Notice {
  if (!registeredAt) return { text: '未登録', tone: 'warning' }
  const days = daysUntilTokenExpiry(registeredAt)
  if (days < 0) return { text: '期限切れの可能性', tone: 'danger' }
  if (days <= expiryNoticeDays) return { text: `あと ${days} 日`, tone: 'warning' }
  return { text: '登録済み', tone: 'ok' }
}
