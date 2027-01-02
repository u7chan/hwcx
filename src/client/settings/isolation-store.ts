import { computed, signal } from 'hono/jsx/signal'
import {
  daysUntilTokenExpiry,
  expiryNoticeDays,
  isolatedProviders,
  isLoginExpired,
  type ChatGptLogin,
  type IsolatedProvider,
  type IsolationSettings,
} from '../../shared/isolation'
import { api } from '../api'
import { agentStatuses } from '../projects/agent-status-store'
import { projectsState } from '../projects/projects-store'
import { settingsPage } from './settings-page-store'

export const isolationSettings = signal<IsolationSettings | null>(null)
export const isolationEnabled = computed(() =>
  isolatedProviders.some((provider) => isolationSettings.value?.[provider].enabled),
)
export const isolationError = signal('')
export const savingIsolation = signal(false)
export const askingConsent = signal<IsolatedProvider | null>(null)
export const disabledWhileRunning = signal<ReadonlySet<IsolatedProvider>>(new Set())
export const tokenDraft = signal('')
export const hasUnsavedToken = computed(
  () => settingsPage.value === 'isolation/token' && !!tokenDraft.value.trim(),
)
export const replacingToken = signal(false)
export const chatGptLoginUrl = signal('')
export const chatGptLoginUnavailable = signal(false)
export const callbackDraft = signal('')
export const hasUnsavedCallback = computed(
  () => settingsPage.value === 'isolation/chatgpt' && !!callbackDraft.value.trim(),
)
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

function hasRunningIsolatedAgent(provider: IsolatedProvider) {
  const state = projectsState.value
  if (state.status !== 'ready') return false
  const statuses = agentStatuses.value
  return state.projects
    .flatMap(({ agents }) => agents)
    .some(
      ({ id, provider: agentProvider, isolation }) =>
        isolation &&
        agentProvider === provider &&
        !!statuses[id] &&
        statuses[id].state !== 'stopped',
    )
}

export function loadIsolation() {
  isolationError.value = ''
  askingConsent.value = null
  disabledWhileRunning.value = new Set()
  return requestSettings(api.isolation.$get(), '隔離モードの設定を取得できませんでした')
}

export async function setIsolationEnabled(provider: IsolatedProvider, enabled: boolean) {
  const saved = await saveSettings(
    api.isolation.$put({ json: { provider, enabled } }),
    '隔離モードの設定を保存できませんでした',
  )
  askingConsent.value = null
  if (!saved) return
  const next = new Set(disabledWhileRunning.value)
  if (!enabled && hasRunningIsolatedAgent(provider)) next.add(provider)
  else next.delete(provider)
  disabledWhileRunning.value = next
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
