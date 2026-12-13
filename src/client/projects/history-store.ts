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
