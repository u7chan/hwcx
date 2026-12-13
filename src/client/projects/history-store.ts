import { signal } from 'hono/jsx/signal'
import type { Message } from '../../server/history'
import { api } from '../api'
import { conversationMode, getSelectedAgent } from './projects-store'

export const historyState = signal<Message[] | string>('読み込み中…')

export function watchHistory() {
  if (!getSelectedAgent()?.terminal || conversationMode.value !== 'GUI') return
  const controller = new AbortController()
  historyState.value = '読み込み中…'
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
