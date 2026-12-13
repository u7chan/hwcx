import { signal } from 'hono/jsx/signal'
import type { Message } from '../../server/history'
import { api } from '../api'
import { conversationMode, getSelectedAgent, setConversationMode } from './projects-store'

export const working = signal(false)
export const historyState = signal<Message[] | string>('読み込み中…')

export function watchHistory() {
  if (!getSelectedAgent()?.terminal || conversationMode.value !== 'GUI') return
  working.value = false
  historyState.value = '読み込み中…'
  sendError.value = ''
  const events = new EventSource('/api' + api.sandbox.events.$path())
  let controller: AbortController | undefined
  function refresh() {
    controller?.abort()
    controller = new AbortController()
    void loadHistory(controller.signal)
  }
  events.onopen = refresh
  events.onmessage = refresh
  events.onerror = () => {
    working.value = false
    if (events.readyState === EventSource.CLOSED)
      sendError.value = '接続できません。再読み込みしてください'
  }
  return () => {
    events.close()
    controller?.abort()
  }
}

async function loadHistory(signal: AbortSignal) {
  try {
    const response = await api.sandbox.history.$get({}, { init: { signal } })
    const data = await response.json()
    if (signal.aborted) return
    working.value = 'working' in data && data.working
    historyState.value = 'messages' in data ? data.messages : data.error
  } catch {
    if (signal.aborted) return
    working.value = false
    historyState.value = '会話履歴を取得できません'
  }
}

export const sending = signal<'message' | 'new' | null>(null)
export const sendError = signal('')

export async function sendMessage(text: string) {
  const history = historyState.value
  const command = text.trim() === '/new' || text.trim() === '/resume'
  if (sending.value || !text.trim() || (!command && !Array.isArray(history))) return false
  sending.value = text.trim() === '/new' ? 'new' : 'message'
  sendError.value = ''
  try {
    const response = await api.sandbox.send.$post({ json: { text: command ? text.trim() : text } })
    if (Number(response.status) === 401) {
      sendError.value = '再ログインしてください'
      return false
    }
    const data = await response.json()
    if ('error' in data) {
      sendError.value = data.error
      return false
    }
    if (sending.value === 'new') {
      if (historyState.value === history) historyState.value = []
    } else if (command) {
      if (getSelectedAgent()?.terminal) setConversationMode('TUI')
    } else if (Array.isArray(history) && historyState.value === history) {
      working.value = true
      historyState.value = [...history, { role: 'user', text, timestampMs: Date.now() }]
    }
    return true
  } catch {
    sendError.value = '送信結果を確認できません。TUIを確認してください'
    return false
  } finally {
    sending.value = null
  }
}
