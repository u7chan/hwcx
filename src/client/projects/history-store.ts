import type { ContextUsage } from '../../server/context'
import { signal } from 'hono/jsx/signal'
import type { Message, listThreads } from '../../server/history'
import { api } from '../api'
import { conversationMode, getSelectedAgent } from './projects-store'

export const contextUsage = signal<ContextUsage | null>(null)
export const modelInfo = signal<{ id: string; model: string; effort: string } | null>(null)
export const working = signal(false)
export const historyState = signal<Message[] | string | { tuiNotice: string } | null>(null)

export const currentThread = signal<string | undefined>(undefined)
export const threads = signal<Awaited<ReturnType<typeof listThreads>> | string>('読み込み中…')
type MatchesThread = (prefix: string) => boolean
let refreshHistory: ((matches?: MatchesThread) => Promise<void>) | undefined

function query(): { cli: 'claude' | 'codex' | 'agy' } {
  const id = getSelectedAgent()?.id
  return { cli: id === 'claude' || id === 'agy' ? id : 'codex' }
}

export async function loadThreads() {
  const view = refreshHistory
  threads.value = '読み込み中…'
  try {
    const response = await api.sandbox.threads.$get({ query: query() })
    const data = await response.json()
    if (view !== refreshHistory) return
    threads.value = 'threads' in data ? data.threads : data.error
  } catch {
    if (view !== refreshHistory) return
    threads.value = '履歴一覧を取得できません'
  }
}

export function watchHistory() {
  if (!getSelectedAgent()?.terminal || conversationMode.value !== 'GUI') return
  contextUsage.value = null
  modelInfo.value = null
  currentThread.value = undefined
  working.value = false
  historyState.value = null
  sendError.value = ''
  const events = new EventSource('/api' + api.sandbox.events.$path())
  let controller: AbortController | undefined
  function refresh(matches?: MatchesThread) {
    controller?.abort()
    controller = new AbortController()
    return loadHistory(controller.signal, matches)
  }
  refreshHistory = refresh
  function sync() {
    if (sending.value !== 'new' && sending.value !== 'resume') void refresh()
  }
  events.onopen = sync
  events.onmessage = sync
  events.onerror = () => {
    working.value = false
    if (events.readyState === EventSource.CLOSED) {
      if (historyState.value === null) historyState.value = '接続できません。再読み込みしてください'
      else sendError.value = '接続できません。再読み込みしてください'
    }
  }
  return () => {
    refreshHistory = undefined
    sending.value = null
    stopping.value = false
    events.close()
    controller?.abort()
  }
}

async function loadHistory(signal: AbortSignal, matches?: MatchesThread) {
  function fail(message: string) {
    if (sending.value === 'new' || sending.value === 'resume') sendError.value = message
    else historyState.value = message
  }
  try {
    for (let attempt = 0; !signal.aborted; attempt++) {
      const response = await api.sandbox.history.$get({ query: query() }, { init: { signal } })
      const data = await response.json()
      if (signal.aborted) return
      if ('error' in data) return fail(data.error)
      const prefix = 'messages' in data ? data.threadPrefix : undefined
      // The first history read after a switch may still describe the previous thread.
      if (matches && (!prefix || !matches(prefix))) {
        if (attempt >= 5) return fail('切り替え先の会話を確認できません。もう一度お試しください')
        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)))
        continue
      }
      const info = 'modelInfo' in data ? data.modelInfo : null
      // Menus and transient notices can cover the footer.
      if (info || prefix !== currentThread.value) modelInfo.value = info
      contextUsage.value = 'messages' in data ? (data.context ?? null) : null
      currentThread.value = prefix
      working.value = 'working' in data && data.working
      historyState.value = 'messages' in data ? data.messages : data
      return
    }
  } catch {
    if (signal.aborted) return
    working.value = false
    fail('会話履歴を取得できません')
  }
}

export const sending = signal<'message' | 'new' | 'resume' | null>(null)
export const sendError = signal('')

export const stopping = signal(false)

export async function stopMessage() {
  const view = refreshHistory
  const threadPrefix = currentThread.value
  if (!view || !threadPrefix || !working.value || stopping.value) return
  stopping.value = true
  sendError.value = ''
  try {
    const response = await api.sandbox.stop.$post({ query: query(), json: { threadPrefix } })
    if (Number(response.status) === 401) {
      if (view === refreshHistory) sendError.value = '再ログインしてください'
      return
    }
    const data = await response.json()
    if (view !== refreshHistory) return
    if ('error' in data) sendError.value = data.error
    await view()
  } catch {
    if (view === refreshHistory) sendError.value = '停止を確認できません。TUIを確認してください'
  } finally {
    if (view === refreshHistory) stopping.value = false
  }
}

function readImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export async function sendMessage(text: string, files: File[] = []) {
  const view = refreshHistory
  const history = historyState.value
  const previous = currentThread.value
  const command = text.trim() === '/new' ? 'new' : /^\/resume\s/.test(text.trim()) ? 'resume' : null
  if (sending.value || (!text.trim() && !files.length) || (!command && !Array.isArray(history)))
    return false
  sending.value = command ?? 'message'
  sendError.value = ''
  try {
    const images = await Promise.all(files.map(readImage))
    if (view !== refreshHistory) return false
    const response = await api.sandbox.send.$post({
      query: query(),
      json: { images, text: command ? text.trim() : text, threadPrefix: previous },
    })
    if (view !== refreshHistory) return response.ok
    if (Number(response.status) === 401) {
      sendError.value = '再ログインしてください'
      return false
    }
    const data = await response.json()
    if (view !== refreshHistory) return response.ok
    if ('error' in data) {
      sendError.value = data.error
      return false
    }
    if (command) {
      const target = text.trim().slice('/resume'.length).trim()
      await view?.((prefix) =>
        command === 'resume' ? target.startsWith(prefix) : prefix !== previous,
      )
    } else if (Array.isArray(history) && historyState.value === history) {
      working.value = true
      historyState.value = [
        ...history,
        {
          role: 'user',
          text: files.length
            ? [text, '画像 ' + files.length + '枚'].filter(Boolean).join('\n')
            : text,
          timestampMs: Date.now(),
        },
      ]
    }
    return true
  } catch {
    if (view !== refreshHistory) return false
    sendError.value = '送信結果を確認できません。TUIを確認してください'
    return false
  } finally {
    if (view === refreshHistory) sending.value = null
  }
}
