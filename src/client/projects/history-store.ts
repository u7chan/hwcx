import type { permissionLabels } from '../../shared/project'
import type { HistoryUpdate } from '../../server/conversation/delta'
import type { ContextUsage } from '../../server/conversation/context'
import { computed, signal } from 'hono/jsx/signal'
import type { Message, listThreads } from '../../server/conversation/history'
import { appSettings } from '../settings/app-settings-store'
import { api } from '../api'
import { now } from '../usage/usage-store'
import { openUpdateStream } from '../update-stream'
import { imageTypes } from '../../shared/attachments'
import { isShellCommand } from '../../shared/shell-command'
import { isSlashCommand, plainTextHint } from '../../shared/slash-command'
import { conversationMode, threadListOpen } from './navigation-store'
import {
  getSelectedAgent,
  restartingAgentIds,
  selectedAgentId,
  startingAgentIds,
} from './projects-store'
import { restoreDraft } from './drafts-store'
import { showMessage } from '../dialog-store'
import type { ScheduledMessage } from '../../shared/scheduled'
import type { DelegationReservation } from '../../shared/delegation'

export const contextUsage = signal<ContextUsage | null>(null)
export const cacheExpiresAt = signal<number | null>(null)
export const modelInfo = signal<{
  id: string
  model: string
  effort?: string
  permissionMode?: keyof typeof permissionLabels
} | null>(null)
export const working = signal(false)
const terminalWorkingSinceMs = signal<number | undefined>(undefined)
const compactingSinceMs = signal<number | undefined>(undefined)
export const blocked = signal(false)
export const stopped = signal(false)
export const starting = signal(false)
export const historyState = signal<
  | HistoryMessage[]
  | string
  | {
      tuiNotice: string
      stopped: boolean
      switchable: boolean
      notInstalled?: boolean
      trustFolder?: string
    }
  | null
>(null)

export const historyStatus = computed(() => {
  const history = historyState.value
  if (history === null) return 'loading'
  if (Array.isArray(history)) return 'ready'
  return typeof history === 'string' ? 'error' : 'tui'
})

export const queuedMessages = signal<HistoryMessage[]>([])
export const scheduledMessage = signal<ScheduledMessage | null>(null)
export const delegationReservation = signal<DelegationReservation | null>(null)

export const currentThread = signal<string | undefined>(undefined)
export const threads = signal<Awaited<ReturnType<typeof listThreads>> | string | null>(null)
type MatchesThread = (prefix: string) => boolean
let refreshHistory: ((matches?: MatchesThread) => Promise<void>) | undefined

function query() {
  return { agentId: selectedAgentId.peek()! }
}

let threadsAgentId: string | undefined
let latestThreadsRequest = 0

export function loadListedThreads() {
  const agentId = selectedAgentId.value
  if (agentId && threadListOpen.value) void loadThreads(agentId)
}

async function loadThreads(agentId: string) {
  const request = ++latestThreadsRequest
  if (agentId !== threadsAgentId || !Array.isArray(threads.peek())) threads.value = null
  threadsAgentId = agentId
  let result: typeof threads.value
  try {
    const response = await api.conversation.threads.$get({ query: { agentId } })
    const data = await response.json()
    result = 'threads' in data ? data.threads : data.error
  } catch {
    result = '履歴一覧を取得できません'
  }
  if (request === latestThreadsRequest) threads.value = result
}

const connectingSelectedAgent = computed(() => {
  const id = selectedAgentId.value
  return !!id && (restartingAgentIds.value.has(id) || startingAgentIds.value.has(id))
})

export function updateClockAtCacheExpiry() {
  const expiresAt = cacheExpiresAt.value
  if (expiresAt === null) return
  now.value = Date.now()
  const timer = setTimeout(() => (now.value = Date.now()), expiresAt - Date.now())
  return () => clearTimeout(timer)
}

export function watchHistory() {
  if (!selectedAgentId.value || conversationMode.value !== 'GUI' || connectingSelectedAgent.value)
    return
  contextUsage.value = null
  cacheExpiresAt.value = null
  modelInfo.value = null
  currentThread.value = undefined
  working.value = false
  compactingSinceMs.value = undefined
  blocked.value = false
  stopped.value = false
  starting.value = false
  historyState.value = null
  queuedMessages.value = []
  scheduledMessage.value = null
  delegationReservation.value = null
  retryAtMs.value = null
  sendError.value = ''
  const path = '/api' + api.conversation.events.$path({ query: query() })
  let disconnect: () => void
  let controller: AbortController | undefined
  function connect() {
    disconnect = openUpdateStream<HistoryUpdate>(path, applyHistory, () => {
      working.value = false
      compactingSinceMs.value = undefined
      blocked.value = false
      if (historyState.value === null) historyState.value = '接続できません。再読み込みしてください'
      else sendError.value = '接続できません。再読み込みしてください'
    })
  }
  async function waitForSwitchedThread(matches: MatchesThread, signal: AbortSignal) {
    let attempts = 6
    for (let attempt = 0; attempt < attempts; attempt++) {
      const response = await api.conversation.history.$get({ query: query() }, { init: { signal } })
      const data = await response.json()
      if (signal.aborted) return
      if ('error' in data) {
        sendError.value = data.error
        return
      }
      if ('messages' in data && matches(data.threadPrefix)) {
        applyHistory({ ...data, keep: 0, append: '' })
        return
      }
      if ('starting' in data) attempts = 11
      if (attempt + 1 < attempts)
        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)))
    }
    if (!signal.aborted)
      sendError.value = '切り替え先の会話を確認できません。もう一度お試しください'
  }
  async function refresh(matches?: MatchesThread) {
    disconnect()
    controller?.abort()
    controller = new AbortController()
    const { signal } = controller
    try {
      if (matches) await waitForSwitchedThread(matches, signal)
    } catch {
      if (!signal.aborted) sendError.value = '会話履歴を取得できません'
    } finally {
      if (!signal.aborted) connect()
    }
  }
  refreshHistory = refresh
  connect()
  return () => {
    refreshHistory = undefined
    sending.value = null
    sendingMessage.value = null
    waitingForTuiDraft.value = false
    sendingNow.value = false
    stopping.value = false
    disconnect()
    controller?.abort()
  }
}

function toMessage({ text, ...message }: Message, reveal = false, queued = false) {
  return { ...message, content: signal(text), reveal, queued }
}
export type HistoryMessage = ReturnType<typeof toMessage> & { pending?: boolean; sending?: boolean }
export const sendingMessage = signal<HistoryMessage | null>(null)
export const waitingForTuiDraft = signal(false)
const tuiDraftSuspectedMs = 3000

function hideArrivedSendingMessage(messages: Message[]) {
  const text = sendingMessage.value?.content.value.trim()
  if (
    messages.some(
      (message) =>
        (message.role === 'user' || message.ranBy === 'user') && message.text.trim() === text,
    )
  )
    sendingMessage.value = null
}

function applyHistory(data: HistoryUpdate) {
  terminalWorkingSinceMs.value = 'messages' in data && data.working ? data.statusSinceMs : undefined
  compactingSinceMs.value = 'messages' in data ? data.compactingSinceMs : undefined
  starting.value = 'starting' in data
  if ('starting' in data) {
    stopped.value = false
    historyState.value = null
    return
  }
  if ('error' in data) {
    working.value = false
    blocked.value = false
    stopped.value = false
    historyState.value = data.error
    return
  }
  if ('tuiNotice' in data) {
    currentThread.value = undefined
    working.value = false
    blocked.value = false
    stopped.value = false
    contextUsage.value = null
    cacheExpiresAt.value = null
    modelInfo.value = null
    queuedMessages.value = []
    scheduledMessage.value = null
    delegationReservation.value = null
    historyState.value = data
    return
  }
  const { threadPrefix, modelInfo: info, context, keep, append, messages } = data
  cacheExpiresAt.value = data.cacheExpiresAt ?? null
  hideArrivedSendingMessage(messages)
  const sameThread = threadPrefix === currentThread.value
  const footerCovered = !info && sameThread
  if (!footerCovered && JSON.stringify(info) !== JSON.stringify(modelInfo.value))
    modelInfo.value = info
  if (JSON.stringify(context ?? null) !== JSON.stringify(contextUsage.value))
    contextUsage.value = context ?? null
  currentThread.value = threadPrefix
  working.value = data.working
  blocked.value = data.blocked
  stopped.value = !!data.stopped
  if (JSON.stringify(data.scheduled ?? null) !== JSON.stringify(scheduledMessage.value))
    scheduledMessage.value = data.scheduled ?? null
  const reservation = data.delegationReservation ?? null
  if (JSON.stringify(reservation) !== JSON.stringify(delegationReservation.value))
    delegationReservation.value = reservation
  const queued = data.queued ?? []
  if (queued.length || queuedMessages.value.length)
    queuedMessages.value = queued.map((message) => toMessage(message, false, true))
  const history = historyState.value
  const before = Array.isArray(history) ? history : []
  if (append) before[keep - 1].content.value += append
  const last = before.at(-1)
  const pending = sameThread && last?.pending && keep + messages.length === before.length - 1
  if (pending && !messages.length) return
  if (!Array.isArray(history) || before.length !== keep || messages.length) {
    const arrivedWhileViewing = Array.isArray(history) && sameThread
    const replacedMessages = before.slice(keep).filter((item) => !item.exchange?.id)
    let position = 0
    historyState.value = [
      ...before.slice(0, keep),
      ...messages.map((message) => {
        if (message.exchange?.id) return toMessage(message)
        const replaced = replacedMessages[position++]
        const reveal = replaced ? replaced.reveal : message.role === 'assistant'
        return toMessage(message, arrivedWhileViewing && reveal)
      }),
      ...(pending ? [last] : []),
    ]
  }
}

export const sending = signal<'message' | 'compact' | 'new' | 'resume' | null>(null)
export const sendError = signal('')

export const stopping = signal(false)
export const compacting = computed(
  () => sending.value === 'compact' || compactingSinceMs.value != null,
)
export const workingSinceMs = computed(() => {
  if (compacting.value) return compactingSinceMs.value ?? null
  const history = historyState.value
  if (!working.value || !Array.isArray(history)) return null
  if (terminalWorkingSinceMs.value != null) return terminalWorkingSinceMs.value
  return (
    history.findLast(
      (message) =>
        (message.role === 'user' && !message.sentMidTurn) || message.role === 'notification',
    )?.timestampMs ?? null
  )
})

export const canSwitchConversation = computed(() => {
  if (
    sending.value ||
    compacting.value ||
    working.value ||
    stopping.value ||
    blocked.value ||
    stopped.value
  )
    return false
  const history = historyState.value
  return !history || typeof history !== 'object' || Array.isArray(history) || history.switchable
})
export const canCompact = computed(
  () =>
    !!currentThread.value &&
    historyStatus.value === 'ready' &&
    !sending.value &&
    !compacting.value &&
    !working.value &&
    !blocked.value &&
    !stopped.value &&
    !stopping.value,
)

async function readJson<R extends { status: number; json(): Promise<unknown> }>(
  response: R,
): Promise<Awaited<ReturnType<R['json']>> | { error: string }> {
  if (Number(response.status) === 401) return { error: '再ログインしてください' }
  return (await response.json()) as Awaited<ReturnType<R['json']>>
}

export const sendingNow = signal(false)
const retryAtMs = signal<number | null>(null)
export const canSendNow = computed(
  () =>
    getSelectedAgent()?.provider !== 'codex' &&
    working.value &&
    !blocked.value &&
    queuedMessages.value.length > 0 &&
    (!appSettings.value.autoInterrupt ||
      (retryAtMs.value !== null && retryAtMs.value === queuedMessages.value.at(-1)?.timestampMs)),
)

const missedInterrupt = signal<{ timestampMs: number; text: string } | null>(null)
export const conversationAlert = computed(() => {
  if (sendError.value) return sendError.value
  const missed = missedInterrupt.value
  const stillQueued = queuedMessages.value.at(-1)?.timestampMs === missed?.timestampMs
  return missed && working.value && stillQueued ? missed.text : ''
})

export function dismissAlert() {
  sendError.value = ''
  missedInterrupt.value = null
}

export async function sendQueuedNow() {
  const view = refreshHistory
  const threadPrefix = currentThread.value
  const timestampMs = queuedMessages.value.at(-1)?.timestampMs
  if (
    !view ||
    !threadPrefix ||
    !timestampMs ||
    !canSendNow.value ||
    sendingNow.value ||
    stopping.value ||
    sending.value
  )
    return
  sendingNow.value = true
  dismissAlert()
  try {
    const response = await api.conversation['send-now'].$post({
      query: query(),
      json: { threadPrefix, timestampMs },
    })
    const data = await readJson(response)
    if (view !== refreshHistory) return
    if (Number(response.status) === 409 && 'error' in data)
      missedInterrupt.value = { timestampMs, text: data.error }
    else if ('error' in data) sendError.value = data.error
    else retryAtMs.value = null
    if (Number(response.status) !== 401) await view()
  } catch {
    if (view === refreshHistory) sendError.value = '割り込みを確認できません。TUIを確認してください'
  } finally {
    if (view === refreshHistory) sendingNow.value = false
  }
}

export async function stopMessage() {
  const view = refreshHistory
  const threadPrefix = currentThread.value
  const agent = getSelectedAgent()
  if (!view || !agent || !threadPrefix || !working.value || stopping.value) return
  stopping.value = true
  sendError.value = ''
  try {
    const response = await api.conversation.stop.$post({ query: query(), json: { threadPrefix } })
    const data = await readJson(response)
    const restoreError =
      'unsent' in data && data.unsent !== undefined
        ? await restoreDraft(agent.projectId, agent.id, { ...data, unsent: data.unsent })
        : ''
    if (view !== refreshHistory) return
    sendError.value = 'error' in data ? data.error : restoreError
    if (Number(response.status) !== 401) await view()
  } catch {
    if (view === refreshHistory) sendError.value = '停止を確認できません。TUIを確認してください'
  } finally {
    if (view === refreshHistory) stopping.value = false
  }
}

export const trustingFolder = signal(false)

export async function trustFolder() {
  if (trustingFolder.value) return
  trustingFolder.value = true
  try {
    const data = await readJson(await api.conversation.trust.$post({ query: query() }))
    if ('error' in data) showMessage(data.error)
  } catch {
    showMessage('信頼できたか確認できません。TUIで確認してください')
  } finally {
    trustingFolder.value = false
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

export async function sendMessage(text: string, files: File[] = [], references: string[] = []) {
  const view = refreshHistory
  const history = historyState.value
  const previous = currentThread.value
  const command = text.trim() === '/new' ? 'new' : /^\/resume\s/.test(text.trim()) ? 'resume' : null
  if (
    sending.value ||
    (compacting.value && !working.value) ||
    (!text.trim() && !files.length && !references.length) ||
    (!command && !Array.isArray(history))
  )
    return false
  if (working.value && isSlashCommand(text)) {
    sendError.value = '処理中はコマンドを送信できません。' + plainTextHint
    return false
  }
  const compact = text.trim() === '/compact'
  if (compact && !canCompact.value) return false
  const queued = working.value
  sending.value = compact ? 'compact' : (command ?? 'message')
  sendError.value = ''
  let draftTimer: number | undefined
  try {
    const imageFiles = files.filter((file) => imageTypes.includes(file.type))
    const otherFiles = files.filter((file) => !imageTypes.includes(file.type))
    const images = await Promise.all(imageFiles.map(readImage))
    if (view !== refreshHistory) return false
    const agent = getSelectedAgent()
    const shellCommand = !!agent && isShellCommand(agent.provider, text)
    const outgoing = (queuedAtMs?: number) =>
      toMessage(
        {
          ...(shellCommand && !queuedAtMs
            ? { role: 'command', ranBy: 'user', text: text.slice(1) }
            : { role: 'user', text }),
          ...(images.length ? { images } : {}),
          ...(otherFiles.length ? { files: otherFiles.map((file) => file.name) } : {}),
          ...(references.length ? { references } : {}),
          timestampMs: queuedAtMs ?? Date.now(),
        },
        false,
        !!queuedAtMs,
      )
    if (!command && !compact) sendingMessage.value = { ...outgoing(), sending: true }
    if (!files.length && !isSlashCommand(text))
      draftTimer = window.setTimeout(() => {
        if (view === refreshHistory) waitingForTuiDraft.value = true
      }, tuiDraftSuspectedMs)
    const response = await api.conversation.send.$post({
      query: query(),
      form: {
        text: command ? text.trim() : text,
        threadPrefix: previous ?? '',
        files,
        references,
        autoInterrupt: appSettings.value.autoInterrupt && queued ? 'on' : 'off',
      },
    })
    const data = await readJson(response)
    if (view !== refreshHistory) return response.ok
    if ('error' in data) {
      sendError.value = data.error
      return false
    }
    if ('retryAtMs' in data) {
      retryAtMs.value = typeof data.retryAtMs === 'number' ? data.retryAtMs : null
      if ('warning' in data && typeof data.warning === 'string') sendError.value = data.warning
      await view?.()
      return true
    }
    if (compact) {
      if (
        historyState.value === history &&
        'compactingSinceMs' in data &&
        typeof data.compactingSinceMs === 'number'
      )
        compactingSinceMs.value = data.compactingSinceMs
      return true
    }
    if (command) {
      const target = text.trim().slice('/resume'.length).trim()
      await view?.((prefix) =>
        command === 'resume' ? target.startsWith(prefix) : prefix !== previous,
      )
    } else if (Array.isArray(history) && historyState.value === history) {
      const queuedAtMs =
        'queuedAtMs' in data && typeof data.queuedAtMs === 'number' ? data.queuedAtMs : undefined
      if (queuedAtMs && queuedMessages.value.some((item) => item.timestampMs === queuedAtMs))
        return true
      const message = outgoing(queuedAtMs)
      if (queuedAtMs) queuedMessages.value = [...queuedMessages.value, message]
      else {
        terminalWorkingSinceMs.value = undefined
        working.value = true
        historyState.value = [...history, { ...message, pending: true }]
      }
    }
    return true
  } catch {
    if (view === refreshHistory) sendError.value = '送信結果を確認できません。TUIを確認してください'
    return false
  } finally {
    window.clearTimeout(draftTimer)
    if (view === refreshHistory) {
      sending.value = null
      sendingMessage.value = null
      waitingForTuiDraft.value = false
    }
  }
}
