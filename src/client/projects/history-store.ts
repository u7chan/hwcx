import { signal } from 'hono/jsx/signal'
import type { Message } from '../../server/history'
import { api } from '../api'
import { conversationMode, getSelectedAgent } from './projects-store'

export const historyState = signal<Message[] | string>('読み込み中…')

export function watchHistory() {
  if (!getSelectedAgent()?.terminal || conversationMode.value !== 'GUI') return
  const controller = new AbortController()
  historyState.value = '読み込み中…'
  sendError.value = ''
  void loadHistory(controller.signal)
  return () => controller.abort()
}

async function loadHistory(signal: AbortSignal) {
  try {
    const response = await api.sandbox.history.$get({}, { init: { signal } })
    const data = await response.json()
    if (!signal.aborted) historyState.value = 'messages' in data ? data.messages : data.error
  } catch {
    if (!signal.aborted) historyState.value = '会話履歴を取得できません'
  }
}

export function watchReply() {
  const history = historyState.value
  if (
    conversationMode.value !== 'GUI' ||
    !getSelectedAgent()?.terminal ||
    !Array.isArray(history) ||
    history.at(-1)?.role !== 'user' ||
    sending.value
  )
    return

  const controller = new AbortController()
  const { signal } = controller
  let attempts = 0
  let timer = window.setTimeout(refresh, 1500)
  async function refresh() {
    try {
      const response = await api.sandbox.history.$get({}, { init: { signal } })
      const data = await response.json()
      if (signal.aborted) return
      if ('messages' in data && data.messages.length > history.length) {
        historyState.value = data.messages
        return
      }
      if (response.status < 500 && !response.ok) {
        sendError.value = '履歴を更新できません。再読み込みしてください'
        return
      }
    } catch {
      if (signal.aborted) return
    }
    if (++attempts >= 65) {
      sendError.value = '回答を確認できません。TUIを確認してください'
      return
    }
    timer = window.setTimeout(refresh, Math.min(10000, 1500 + attempts * 500))
  }
  return () => {
    clearTimeout(timer)
    controller.abort()
  }
}

export const sending = signal(false)
export const sendError = signal('')

export async function sendMessage(text: string) {
  const history = historyState.value
  if (sending.value || !text.trim() || !Array.isArray(history)) return false
  sending.value = true
  sendError.value = ''
  try {
    const response = await api.sandbox.send.$post({ json: { text } })
    if (Number(response.status) === 401) {
      sendError.value = '再ログインしてください'
      return false
    }
    const data = await response.json()
    if ('error' in data) {
      sendError.value = data.error
      return false
    }
    if (historyState.value === history) {
      historyState.value = [...history, { role: 'user', text, timestampMs: Date.now() }]
    }
    return true
  } catch {
    sendError.value = '送信結果を確認できません。TUIを確認してください'
    return false
  } finally {
    sending.value = false
  }
}
