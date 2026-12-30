import type { permissionLabels } from '../../shared/project'
import type { HistoryUpdate } from '../../server/conversation/delta'
import type { ContextUsage } from '../../server/conversation/context'
import { computed, signal } from 'hono/jsx/signal'
import type { DisplayedMessage } from '../../server/conversation/command-output'
import type { listThreads } from '../../server/conversation/history'
import { appSettings } from '../settings/app-settings-store'
import { api } from '../api'
import { updateNow } from '../now-store'
import { openUpdateStream } from '../update-stream'
import {
  conversationView,
  forgetConversationView,
  lastConversationRange,
  rememberLastConversation,
  rememberOldestItem,
} from './conversation-views'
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
import {
  loadOutputsOfOpenCommands,
  outputStateOf,
  resetOutputs,
  showOutputsOf,
} from './output-store'
import { copyToMemory } from './drafts'
import { restoreDraft } from './drafts-store'
import { showMessage } from '../dialog-store'
import type { ScheduledMessage } from '../../shared/scheduled'
import type { DelegationReservation } from '../../shared/delegation'
import type { PermissionRequest } from '../../shared/permission-request'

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
export const permissionRequest = signal<PermissionRequest | null>(null)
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

export const currentConversation = signal<string | undefined>(undefined)
export const olderMessages = signal<HistoryMessage[]>([])
export const olderHistoryState = signal<'none' | 'idle' | 'syncing' | 'loading' | 'failed'>('none')
export const lostRanges = signal(0)
const pageHeadIds = new Set<string>()
let older = { before: null as string | null, version: '' }
let olderRequest: AbortController | undefined
let rejectedOlderVersion: string | undefined
let connectionStarted = false
let requestedFrom: string | undefined

export function startsLoadedPage(id: string) {
  return pageHeadIds.has(id)
}

export const historyStatus = computed(() => {
  const history = historyState.value
  if (history === null) return 'loading'
  if (Array.isArray(history)) return 'ready'
  return typeof history === 'string' ? 'error' : 'tui'
})

export const queuedMessages = signal<HistoryMessage[]>([])
export const scheduledMessage = signal<ScheduledMessage | null>(null)
export const delegationReservations = signal<DelegationReservation[]>([])

export const currentThread = signal<string | undefined>(undefined)
export const threads = signal<Awaited<ReturnType<typeof listThreads>> | string | null>(null)
const chosenThreadScope = signal<'worktree' | 'project'>('worktree')
export const canListProjectThreads = computed(() => {
  const agent = getSelectedAgent()
  return agent?.provider === 'claude' && !agent.isolation
})
export const threadScope = computed(() =>
  canListProjectThreads.value ? chosenThreadScope.value : 'worktree',
)

export function showThreadsIn(scope: 'worktree' | 'project') {
  chosenThreadScope.value = scope
}

type MatchesThread = (prefix: string) => boolean
let refreshHistory: ((matches?: MatchesThread) => Promise<void>) | undefined

function query() {
  return { agentId: selectedAgentId.peek()! }
}

let threadsSource: string | undefined
let latestThreadsRequest = 0

export function loadListedThreads() {
  const agentId = selectedAgentId.value
  const scope = threadScope.value
  if (agentId && threadListOpen.value) void loadThreads(agentId, scope)
}

async function loadThreads(agentId: string, scope: 'worktree' | 'project') {
  const request = ++latestThreadsRequest
  const source = agentId + '/' + scope
  if (source !== threadsSource || !Array.isArray(threads.peek())) threads.value = null
  threadsSource = source
  let result: typeof threads.value
  try {
    const response = await api.conversation.threads.$get({
      query: { agentId, scope: scope === 'project' ? scope : undefined },
    })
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
  updateNow()
  const timer = setTimeout(updateNow, expiresAt - Date.now())
  return () => clearTimeout(timer)
}

function clearRange() {
  olderRequest?.abort()
  olderMessages.value = []
  olderHistoryState.value = 'none'
  older = { before: null, version: '' }
}

function clearConversation() {
  resetOutputs()
  clearRange()
  pageHeadIds.clear()
  currentConversation.value = undefined
  currentThread.value = undefined
  working.value = false
  blocked.value = false
  permissionRequest.value = null
  stopped.value = false
  contextUsage.value = null
  cacheExpiresAt.value = null
  modelInfo.value = null
  queuedMessages.value = []
  scheduledMessage.value = null
  delegationReservations.value = []
}

export function markReservationSending(reservation: DelegationReservation) {
  const current = delegationReservations.peek()
  if (!current.includes(reservation)) return
  delegationReservations.value = current.map((item) =>
    item === reservation
      ? { ...item, state: 'sending', failure: undefined, retryable: undefined }
      : item,
  )
  void refreshHistory?.()
}

export function watchHistory() {
  if (!selectedAgentId.value || conversationMode.value !== 'GUI' || connectingSelectedAgent.value)
    return
  clearConversation()
  compactingSinceMs.value = undefined
  starting.value = false
  historyState.value = null
  retryAtMs.value = null
  sendError.value = ''
  let disconnect: () => void
  let controller: AbortController | undefined
  function connect() {
    disconnect = openUpdateStream<HistoryUpdate>(startConnection, applyHistory, () => {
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
      if ('threadPrefix' in data && matches(data.threadPrefix)) {
        const { agentId } = query()
        const conversation = data.sessionId ?? data.threadPrefix
        const view = conversationView(agentId, conversation)
        rememberLastConversation(agentId, conversation)
        if (view && view.oldestId !== data.messages[0]?.id) {
          clearConversation()
          historyState.value = null
          return
        }
        connectionStarted = true
        requestedFrom = undefined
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
    waitingForTuiDraft.value = false
    sendingNow.value = false
    stopping.value = false
    disconnect()
    controller?.abort()
  }
}

let localMessageCount = 0

function firstReceivedId(messages: HistoryMessage[]) {
  return messages.find((message) => !message.pending)?.id
}

function displayedRange() {
  const conversation = currentConversation.peek()
  const history = historyState.peek()
  if (!conversation || !Array.isArray(history)) return
  const from = firstReceivedId([...olderMessages.peek(), ...history])
  return from ? { conversation, from } : undefined
}

function startConnection() {
  olderRequest?.abort()
  if (['idle', 'loading'].includes(olderHistoryState.peek())) olderHistoryState.value = 'syncing'
  const range = displayedRange() ?? lastConversationRange(query().agentId)
  connectionStarted = true
  requestedFrom = range?.from
  return '/api' + api.conversation.events.$path({ query: { ...query(), ...range } })
}

export async function loadOlderHistory() {
  const conversation = currentConversation.peek()
  const history = historyState.peek()
  const { before, version } = older
  const head = Array.isArray(history) ? firstReceivedId(history) : undefined
  if (olderHistoryState.peek() === 'loading' || !conversation || !head || !before) return
  if (connectionStarted) {
    olderHistoryState.value = 'syncing'
    return
  }
  olderHistoryState.value = 'loading'
  olderRequest = new AbortController()
  const { signal } = olderRequest
  try {
    const response = await api.conversation.history.$get(
      { query: { ...query(), before, conversation, head, version } },
      { init: { signal } },
    )
    const data = await response.json()
    if (signal.aborted) return
    if (Number(response.status) === 409) {
      rejectedOlderVersion = version
      olderHistoryState.value = 'failed'
      void refreshHistory?.()
      return
    }
    if (!('messages' in data)) {
      olderHistoryState.value = 'failed'
      return
    }
    const [first] = data.messages
    const advanced = !!first && data.before !== before
    if (advanced) {
      pageHeadIds.add(first.id)
      rememberOldestItem(query().agentId, conversation, first.id)
      olderMessages.value = [
        ...data.messages.map((message) => toMessage(message)),
        ...olderMessages.peek(),
      ]
    }
    older = { before: advanced ? data.before : null, version }
    olderHistoryState.value = older.before ? 'idle' : 'none'
  } catch {
    if (!signal.aborted) olderHistoryState.value = 'failed'
  }
}

function followOlderHistory(before: string | null, version: string, rangeReplaced: boolean) {
  if (!rangeReplaced && version === older.version) return
  olderRequest?.abort()
  if (!rangeReplaced && olderMessages.peek().length) {
    void refreshHistory?.()
    return
  }
  olderMessages.value = []
  older = { before, version }
  const rejected = version === rejectedOlderVersion
  olderHistoryState.value = before ? (rejected ? 'failed' : 'idle') : 'none'
}

function isUnchanged(item: HistoryMessage, { text, ...message }: DisplayedMessage) {
  const { content, output: _output, reveal: _reveal, queued: _queued, ...known } = item
  return content.peek() === text && JSON.stringify(known) === JSON.stringify(message)
}

function toMessage({ text, ...message }: DisplayedMessage, reveal = false, queued = false) {
  return { ...message, content: signal(text), output: outputStateOf(message), reveal, queued }
}
export type HistoryMessage = ReturnType<typeof toMessage> & { pending?: boolean; sending?: boolean }
type Send = {
  kind: 'message' | 'compact' | 'new' | 'resume'
  message?: HistoryMessage
}
const sendsByAgent = signal<Record<string, Send | undefined>>({})
export const sending = computed(() => sendsByAgent.value[selectedAgentId.value ?? '']?.kind ?? null)
export const sendingMessage = computed(
  () => sendsByAgent.value[selectedAgentId.value ?? '']?.message ?? null,
)

function setSend(agentId: string, send?: Send) {
  sendsByAgent.value = { ...sendsByAgent.value, [agentId]: send }
}

export const waitingForTuiDraft = signal(false)
const tuiDraftSuspectedMs = 3000

function hideArrivedSendingMessage(messages: DisplayedMessage[]) {
  const text = sendingMessage.value?.content.value.trim()
  if (
    sending.value &&
    messages.some(
      (message) =>
        (message.role === 'user' || message.ranBy === 'user') && message.text.trim() === text,
    )
  )
    setSend(selectedAgentId.peek()!, { kind: sending.value })
}

function updateIfChanged<T>(state: { value: T }, next: T) {
  if (JSON.stringify(next) !== JSON.stringify(state.value)) state.value = next
}

function applyHistory(data: HistoryUpdate) {
  terminalWorkingSinceMs.value = 'messages' in data && data.working ? data.statusSinceMs : undefined
  compactingSinceMs.value = 'messages' in data ? data.compactingSinceMs : undefined
  starting.value = 'starting' in data
  if (!('messages' in data)) {
    resetOutputs()
    clearRange()
  }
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
    clearConversation()
    historyState.value = data
    return
  }
  const { threadPrefix, modelInfo: info, context, keep, append, messages } = data
  const { agentId } = query()
  const conversation = data.sessionId ?? threadPrefix
  const sameConversation = conversation === currentConversation.peek()
  const live = Array.isArray(historyState.value) ? historyState.value : []
  const firstId = messages[0]?.id
  const expectedFirstId = connectionStarted ? requestedFrom : firstReceivedId(live)
  const rangeReplaced =
    keep === 0 && (connectionStarted || !sameConversation || firstId !== expectedFirstId)
  const rangeLost = rangeReplaced && !!expectedFirstId && firstId !== expectedFirstId
  const before = connectionStarted ? [...olderMessages.peek(), ...live] : live
  connectionStarted = false
  if (rangeLost) {
    if (sameConversation) forgetConversationView(agentId, conversation)
    lostRanges.value++
  }
  if (rangeReplaced && firstId) {
    if (!sameConversation || rangeLost) pageHeadIds.clear()
    pageHeadIds.add(firstId)
    rememberOldestItem(agentId, conversation, firstId)
  }
  rememberLastConversation(agentId, conversation)
  currentConversation.value = conversation
  showOutputsOf({
    agentId,
    id: conversation,
    resync: () => void refreshHistory?.(),
  })
  cacheExpiresAt.value = data.cacheExpiresAt ?? null
  hideArrivedSendingMessage(messages)
  const sameThread = threadPrefix === currentThread.value
  const footerCovered = !info && sameThread
  if (!footerCovered) updateIfChanged(modelInfo, info)
  updateIfChanged(contextUsage, context ?? null)
  currentThread.value = threadPrefix
  working.value = data.working
  blocked.value = data.blocked
  updateIfChanged(permissionRequest, data.permissionRequest ?? null)
  stopped.value = !!data.stopped
  updateIfChanged(scheduledMessage, data.scheduled ?? null)
  updateIfChanged(delegationReservations, data.delegationReservations ?? [])
  const queued = data.queued ?? []
  if (queued.length || queuedMessages.value.length)
    queuedMessages.value = queued.map((message) => toMessage(message, false, true))
  const history = historyState.value
  followOlderHistory(data.before, data.olderVersion, rangeReplaced)
  if (append) before[keep - 1].content.value += append
  const last = before.at(-1)
  const pending = sameThread && last?.pending && keep + messages.length === before.length - 1
  if (pending && !messages.length) return
  if (!Array.isArray(history) || before.length !== keep || messages.length) {
    const arrivedWhileViewing = Array.isArray(history) && sameThread && !rangeLost
    const known = new Map(before.map((message) => [message.id, message]))
    historyState.value = [
      ...before.slice(0, keep),
      ...messages.map((message) => {
        const item = known.get(message.id)
        if (item && isUnchanged(item, message)) return item
        const reveal = item ? item.reveal : message.role === 'assistant'
        return toMessage(message, arrivedWhileViewing && reveal)
      }),
      ...(pending ? [last] : []),
    ]
    loadOutputsOfOpenCommands(messages)
  }
}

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
export const conversationIdle = computed(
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
    const data = await response.json()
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
    const data = await response.json()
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
    const data = await (await api.conversation.trust.$post({ query: query() })).json()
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

export async function takeOverThread(threadId: string) {
  const view = refreshHistory
  const agentId = selectedAgentId.peek()
  if (!view || !agentId || sending.value) return
  setSend(agentId, { kind: 'resume' })
  sendError.value = ''
  let copiedId: string | undefined
  try {
    const response = await api.conversation.threads[':threadId'].copy.$post({
      param: { threadId },
      query: query(),
    })
    const data = await response.json()
    if (view !== refreshHistory) return
    if ('error' in data) sendError.value = data.error
    else copiedId = data.threadId
  } catch {
    if (view === refreshHistory)
      sendError.value = '会話を引き継げたか確認できません。会話履歴を確認してください'
  } finally {
    setSend(agentId)
  }
  if (copiedId) await sendMessage('/resume ' + copiedId)
}

export async function sendMessage(text: string, files: File[] = [], references: string[] = []) {
  const view = refreshHistory
  const agentId = selectedAgentId.peek()
  const history = historyState.value
  const previous = currentThread.value
  const command = text.trim() === '/new' ? 'new' : /^\/resume\s/.test(text.trim()) ? 'resume' : null
  if (
    !agentId ||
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
  if (compact && !conversationIdle.value) return false
  const queued = working.value
  const kind = compact ? 'compact' : (command ?? 'message')
  setSend(agentId, { kind })
  sendError.value = ''
  let draftTimer: number | undefined
  try {
    const imageFiles = files.filter((file) => imageTypes.includes(file.type))
    const otherFiles = files.filter((file) => !imageTypes.includes(file.type))
    const images = await Promise.all(imageFiles.map(readImage))
    const uploads = await Promise.all(files.map(copyToMemory))
    if (view !== refreshHistory) return false
    const agent = getSelectedAgent()
    const shellCommand = !!agent && isShellCommand(agent.provider, text)
    const localId = `local-${++localMessageCount}`
    const outgoing = (queuedAtMs?: number) =>
      toMessage(
        {
          id: queuedAtMs ? `queued-${queuedAtMs}` : localId,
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
    if (!command && !compact) setSend(agentId, { kind, message: { ...outgoing(), sending: true } })
    if (!files.length && !isSlashCommand(text))
      draftTimer = window.setTimeout(() => {
        if (view === refreshHistory) waitingForTuiDraft.value = true
      }, tuiDraftSuspectedMs)
    const response = await api.conversation.send.$post({
      query: query(),
      form: {
        text: command ? text.trim() : text,
        threadPrefix: previous ?? '',
        files: uploads,
        references,
        autoInterrupt: appSettings.value.autoInterrupt && queued ? 'on' : 'off',
      },
    })
    const data = await response.json()
    if (view !== refreshHistory) {
      if ('error' in data && selectedAgentId.peek() === agentId) sendError.value = data.error
      return response.ok
    }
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
    if (selectedAgentId.peek() === agentId)
      sendError.value = '送信結果を確認できません。TUIを確認してください'
    return false
  } finally {
    window.clearTimeout(draftTimer)
    setSend(agentId)
    if (view === refreshHistory) waitingForTuiDraft.value = false
  }
}
