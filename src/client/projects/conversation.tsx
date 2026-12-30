import { appSettings } from '../settings/app-settings-store'
import { memo } from 'hono/jsx/dom'
import { AgentMenu } from './agent-menu'
import { AgentInfoDialog, showAgentInfoDialog } from './agent-info'
import { FavoritePathButtons } from './favorite-paths'
import { FavoritePromptButtons } from './favorite-prompts'
import { SelectionToolbar } from './selection-toolbar'
import { FilePreview } from './file-preview'
import { addDraftReference, draggedReference, setDraggedReference } from './references-store'
import { Composer } from './composer'
import { MessageItem, TurnNotice } from './message-item'
import { ScheduledMessage } from './scheduled-message'
import { DelegationReservations } from './delegation-reservation'
import { IsolatedAgents, IsolatedBadge, IsolatedScope } from './isolated-agents'
import { PermissionRequestDetail } from './permission-request'
import { ToolGroup, isGroupableToolCall, type ToolRun } from './tool-group'
import { useEffect, useRef, useState } from 'hono/jsx'
import { TerminalView } from './terminal'
import { StrokeIcon, trustIconPath, warningIconPath } from './stroke-icon'
import { Elapsed } from './elapsed'
import { AttentionIcon, Spinner } from './status-icon'
import type { Agent } from '../../shared/project'
import { AgentPlace } from './agent-place'
import { ProviderIcon } from './provider-icons'
import { conversationMode, openThreadList, setConversationMode } from './navigation-store'
import {
  getSelectedAgent,
  isolatedAgentsOf,
  restartingAgentIds,
  startAgent,
  startingAgentIds,
} from './projects-store'
import {
  type HistoryMessage,
  currentConversation,
  historyState,
  loadOlderHistory,
  lostRanges,
  olderHistoryState,
  olderMessages,
  startsLoadedPage,
  historyStatus,
  queuedMessages,
  scheduledMessage,
  delegationReservations,
  canSendNow,
  compacting,
  sendingNow,
  sendQueuedNow,
  starting,
  sending,
  sendMessage,
  conversationAlert,
  dismissAlert,
  working,
  blocked,
  stopped,
  canSwitchConversation,
  workingSinceMs,
  stopping,
  stopMessage,
  sendingMessage,
  waitingForTuiDraft,
  trustFolder,
  trustingFolder,
} from './history-store'
import { conversationView, rememberScrollPosition } from './conversation-views'
import { firstVisibleItem, scrollToItem, watchItemMovement } from './visible-item'
import { agentDisplayName } from './agent-status-store'
import './conversation.css'

const newConversationIconPath =
  'M11 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-5 M17.5 3.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z'

const threadsIconPath = 'M3 4v5h5 M3.5 9a9 9 0 1 1 0 6 M12 7v5l3.5 2'

const modeIconPaths = {
  GUI: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Z M8 9h8 M8 13h5',
  TUI: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M7 9l3 3-3 3 M13 15h4',
}

const operatedByMouse = matchMedia('(hover: hover) and (pointer: fine)').matches

const bottomThreshold = 48
const loadOlderWithinPx = 300

function HistoryEnd({
  last,
  agentId,
  conversationId,
}: {
  last: HistoryMessage
  agentId: string
  conversationId: string
}) {
  const lastMessageEnd = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const [showJump, setShowJump] = useState(false)
  useEffect(() => {
    const target = end.current!
    let timer: number | undefined
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = !entries.at(-1)!.isIntersecting
        window.clearTimeout(timer)
        timer = window.setTimeout(() => setShowJump(visible), 90)
      },
      {
        root: target.parentElement,
        rootMargin: '0px 0px 48px',
      },
    )
    observer.observe(target)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
    }
  }, [])
  const rememberPosition = () => {
    const scroller = end.current?.parentElement
    if (!scroller?.clientHeight) return
    const { scrollHeight, scrollTop, clientHeight } = scroller
    rememberScrollPosition(agentId, conversationId, {
      atBottom: scrollHeight - scrollTop - clientHeight <= bottomThreshold,
      topItem: firstVisibleItem(scroller),
    })
    if (scrollTop <= loadOlderWithinPx && olderHistoryState.peek() === 'idle')
      void loadOlderHistory()
  }
  const scrollTo = (target: Element | null | undefined, block: ScrollLogicalPosition) => {
    target?.scrollIntoView({ block })
    rememberPosition()
  }
  useEffect(() => {
    const scroller = end.current!.parentElement!
    const saved = conversationView(agentId, conversationId)
    const restored = saved?.topItem && !saved.atBottom && scrollToItem(scroller, saved.topItem)
    if (!restored) scroller.scrollTop = scroller.scrollHeight
    rememberPosition()
    const stopWatching = watchItemMovement(scroller, () => {
      const topItem = conversationView(agentId, conversationId)?.topItem
      if (topItem) scrollToItem(scroller, topItem)
      rememberPosition()
    })
    scroller.addEventListener('scroll', rememberPosition, { passive: true })
    return () => {
      stopWatching()
      scroller.removeEventListener('scroll', rememberPosition)
    }
  }, [])
  const olderState = olderHistoryState.value
  useEffect(() => {
    if (olderState === 'idle') rememberPosition()
  }, [olderState])
  const positioned = useRef(false)
  const text = last.content.value
  const queued = queuedMessages.value
  const scheduledAtMs = scheduledMessage.value?.dueAtMs
  const selected = getSelectedAgent()
  const delegationCount =
    delegationReservations.value.length + (selected ? isolatedAgentsOf(selected).length : 0)
  useEffect(() => {
    if (!positioned.current) {
      positioned.current = true
      return
    }
    const readingAbove = conversationView(agentId, conversationId)?.atBottom === false
    if (working.value && readingAbove && !last.sending) return
    const lastMessage = lastMessageEnd.current?.previousElementSibling
    scrollTo(last.reveal ? lastMessage : end.current, 'nearest')
  }, [last, text])
  const footerPositioned = useRef(false)
  useEffect(() => {
    if (!footerPositioned.current) {
      footerPositioned.current = true
      return
    }
    if (queued.length || scheduledAtMs || delegationCount) scrollTo(end.current, 'nearest')
  }, [queued.length, scheduledAtMs, delegationCount])
  return (
    <>
      <div ref={lastMessageEnd} />
      {queued.map((message) => (
        <MessageItem key={message.id} message={message} />
      ))}
      {canSendNow.value && (
        <button
          type="button"
          class="send-now"
          disabled={sendingNow.value || stopping.value || !!sending.value}
          onClick={sendQueuedNow}
        >
          {sendingNow.value ? (
            <Spinner />
          ) : (
            <StrokeIcon path="M12 19V5m-6 6 6-6 6 6" size={16} strokeWidth={2.2} />
          )}
          {sendingNow.value ? '中断して送信中…' : '中断して送信'}
        </button>
      )}
      <ScheduledMessage />
      <DelegationReservations />
      <IsolatedAgents />
      <div ref={end} />
      <div class="jump-to-bottom">
        <button
          type="button"
          disabled={!showJump}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => scrollTo(end.current, 'end')}
        >
          <StrokeIcon path="M12 4v16m-7-7 7 7 7-7" size={18} />
        </button>
      </div>
    </>
  )
}

function OlderHistory() {
  const state = olderHistoryState.value
  return (
    <div class="older-history" role="status" hidden={state === 'none'}>
      {state === 'failed' ? (
        <>
          過去の会話を取得できませんでした
          <button type="button" onClick={() => void loadOlderHistory()}>
            再試行
          </button>
        </>
      ) : (
        <>
          <Spinner size={14} />
          過去の会話を読み込み中…
        </>
      )}
    </div>
  )
}

function NewConversation() {
  return (
    <div class="history-notice empty-history">
      <ProviderIcon id={getSelectedAgent()?.provider} />
      <span class="new-conversation-title">何から始めますか？</span>
      <AgentPlace />
      <FavoritePathButtons />
      <FavoritePromptButtons />
    </div>
  )
}

const History = memo(function History({ agentId }: { agentId: string }) {
  const outgoing = sendingMessage.value
  const received = historyState.value
  const history = Array.isArray(received)
    ? [...olderMessages.value, ...received, ...(outgoing ? [outgoing] : [])]
    : received
  const showTools = appSettings.value.showToolCalls
  const conversationId = currentConversation.value ?? ''
  const lostRangeCount = lostRanges.value
  if (history === null) return null
  if (typeof history === 'string') return <p>{history}</p>
  if (!Array.isArray(history))
    return (
      <div class="history-notice" role="status">
        <svg
          width="36"
          height="36"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <rect x="2" y="4" width="20" height="16" rx="3" />
          <path d="m6 9 3 3-3 3m6 0h5" />
        </svg>
        <span>{history.tuiNotice}</span>
        {history.trustFolder && <code class="trust-folder">{history.trustFolder}</code>}
        {history.trustFolder && (
          <button
            type="button"
            class="open-tui"
            disabled={trustingFolder.value}
            onClick={() => void trustFolder()}
          >
            {trustingFolder.value ? (
              <Spinner size={18} />
            ) : (
              <StrokeIcon path={trustIconPath} size={18} />
            )}
            信頼する
          </button>
        )}
        {!history.notInstalled && !history.trustFolder && (
          <button type="button" class="open-tui" onClick={() => setConversationMode('TUI')}>
            <StrokeIcon path={modeIconPaths.TUI} size={18} />
            {history.stopped ? '起動' : '確認'}
          </button>
        )}
      </div>
    )
  if (!history.length)
    return (
      <>
        <NewConversation />
        <IsolatedScope />
        <ScheduledMessage />
        <DelegationReservations />
        <IsolatedAgents />
      </>
    )
  const currentTurnStart = history.findLastIndex((message) => message.role === 'user')
  const turnInProgress = working.value
  const rows: (HistoryMessage | ToolRun)[] = []
  history.forEach((message, index) => {
    const previous = rows.at(-1)
    if (!showTools || !isGroupableToolCall(message)) rows.push(message)
    else if (previous && 'tools' in previous && !startsLoadedPage(message.id))
      previous.tools.push(message)
    else
      rows.push({
        key: 'tools-' + message.id,
        tools: [message],
        inProgress: turnInProgress && index > currentTurnStart,
      })
  })

  return (
    <>
      <IsolatedScope />
      <OlderHistory />
      {rows.map((row) => {
        if ('tools' in row)
          return <ToolGroup key={row.key} tools={row.tools} inProgress={row.inProgress} />
        if (!showTools && (row.ranBy === 'agent' || row.role === 'notification'))
          return <TurnNotice key={row.id} message={row} />
        return <MessageItem key={row.id} message={row} />
      })}
      <HistoryEnd
        key={`${conversationId}-${lostRangeCount}`}
        last={history[history.length - 1]}
        agentId={agentId}
        conversationId={conversationId}
      />
    </>
  )
})

function useKeepAboveSoftKeyboard(section: { current: HTMLElement | null }) {
  useEffect(() => {
    const viewport = window.visualViewport
    const element = section.current
    if (!viewport || !element) return
    const followVisibleArea = () => {
      const zoomed = viewport.scale !== 1
      element.style.maxHeight = zoomed ? '' : `${viewport.height}px`
      element.style.transform =
        zoomed || !viewport.offsetTop ? '' : `translateY(${viewport.offsetTop}px)`
    }
    followVisibleArea()
    viewport.addEventListener('resize', followVisibleArea)
    viewport.addEventListener('scroll', followVisibleArea)
    return () => {
      viewport.removeEventListener('resize', followVisibleArea)
      viewport.removeEventListener('scroll', followVisibleArea)
    }
  }, [])
}

function ConversationAlert() {
  const text = conversationAlert.value
  if (!text) return null
  return (
    <div class="conversation-alert" role="alert">
      <StrokeIcon path={warningIconPath} />
      <span>{text}</span>
      <button type="button" onClick={dismissAlert}>
        <StrokeIcon path="M6 6l12 12M18 6 6 18" size={18} />
      </button>
    </div>
  )
}

function loadingLabel(restarting: boolean, startingAgent: boolean) {
  if (restarting) return '再起動中…'
  if (startingAgent) return '起動中…'
  if (sending.value === 'new') return '新しい会話を作成中…'
  if (sending.value === 'resume') return '会話を切り替え中…'
  if (historyStatus.value === 'loading') return starting.value ? '起動中…' : '会話を読み込み中…'
  return null
}

function liveStatusLabel() {
  if (stopping.value) return '停止中…'
  if (compacting.value) return '圧縮中…'
  if (working.value) return '処理中…'
  return '送信中…'
}

export function Conversation({ agent }: { agent: Agent & { projectId: string } }) {
  const infoDialog = useRef<HTMLDialogElement>(null)
  const section = useRef<HTMLElement>(null)
  const lastLoading = useRef<string | null>(null)
  useKeepAboveSoftKeyboard(section)
  function submit(text: string, files: File[] = [], references: string[] = []) {
    if (working.value || files.length || references.length || text.trim() !== '/resume')
      return sendMessage(text, files, references)
    openThreadList()
    return true
  }
  const name = agentDisplayName(agent)
  const mode = agent.paused ? 'GUI' : conversationMode.value
  const status = historyStatus.value
  const restarting = restartingAgentIds.value.has(agent.id)
  const startingAgent = startingAgentIds.value.has(agent.id)
  const loading = loadingLabel(restarting, startingAgent)
  if (loading) lastLoading.current = loading
  const needsTui = status === 'tui'
  const composerHidden =
    restarting ||
    startingAgent ||
    status === 'loading' ||
    needsTui ||
    stopped.value ||
    !!agent.paused
  const busy = !!loading || !!sending.value || (compacting.value && !working.value)
  const switchDisabled = !!agent.paused || busy || !canSwitchConversation.value
  const canStop = working.value || stopping.value
  const sendDisabled =
    sendingNow.value || busy || stopping.value || blocked.value || status !== 'ready'
  return (
    <section class="conversation" ref={section}>
      <header class="conversation-header">
        <a class="back-to-projects" href="#">
          <StrokeIcon path="M20 12H4m7-7-7 7 7 7" />
        </a>
        <h2>
          <button
            type="button"
            class="conversation-name"
            onClick={() => showAgentInfoDialog(infoDialog.current, agent.id, name)}
          >
            {name}
          </button>
        </h2>
        {agent.isolation && <IsolatedBadge agentId={agent.id} />}
        {mode === 'GUI' && (
          <button
            type="button"
            class="new-conversation-button"
            disabled={switchDisabled}
            onClick={() => void submit('/new')}
          >
            <StrokeIcon path={newConversationIconPath} />
          </button>
        )}
        <div class="agent-controls">
          <div class="mode-switch" role="group">
            {(['GUI', 'TUI'] as const).map((option) => (
              <button
                key={option}
                disabled={agent.paused && option === 'TUI'}
                type="button"
                aria-pressed={mode === option ? 'true' : 'false'}
                onClick={() => setConversationMode(option)}
              >
                <StrokeIcon path={modeIconPaths[option]} />
              </button>
            ))}
          </div>
          <AgentMenu
            worktreeId={agent.worktreeId}
            projectId={agent.projectId}
            agentId={agent.id}
            name={name}
            notificationsDisabled={agent.notificationsDisabled}
            busy={canStop}
            restartable={mode === 'TUI' || !(busy || canStop || blocked.value)}
            primaryAction={
              mode === 'GUI'
                ? {
                    label: '会話履歴',
                    iconPath: threadsIconPath,
                    onSelect: openThreadList,
                  }
                : undefined
            }
          />
        </div>
      </header>
      <AgentInfoDialog
        dialogRef={infoDialog}
        projectId={agent.projectId}
        agentId={agent.id}
        worktreeId={agent.worktreeId}
      />
      <FilePreview />
      <div
        class="chat"
        hidden={mode !== 'GUI'}
        onDragOver={(event: DragEvent) => {
          if (draggedReference.value) event.preventDefault()
        }}
        onDrop={(event: DragEvent) => {
          if (!draggedReference.value) return
          event.preventDefault()
          addDraftReference(draggedReference.value)
          setDraggedReference(null)
        }}
      >
        <div class="messages">
          <div class="working history-notice" role="status" hidden={!loading}>
            <span class="live-label">{loading ?? lastLoading.current}</span>
          </div>
          {!loading && (
            <>
              {operatedByMouse && (
                <SelectionToolbar canQuote={!busy && !blocked.value && !stopped.value} />
              )}
              {!(agent.paused && needsTui) && <History agentId={agent.id} />}
            </>
          )}
        </div>
        {!loading && (canStop || compacting.value || sending.value === 'message') && (
          <div class="live-status" role="status">
            <span class="typing">
              <span />
              <span />
              <span />
            </span>
            <span class="live-label">{liveStatusLabel()}</span>
            {workingSinceMs.value != null && <Elapsed sinceMs={workingSinceMs.value} />}
          </div>
        )}
        {!loading && blocked.value && <PermissionRequestDetail />}
        {!loading && blocked.value && (
          <div class="live-status" role="status">
            <span class="agent-status" data-status="blocked">
              <AttentionIcon />
              入力待ち
            </span>
            <button type="button" class="open-tui" onClick={() => setConversationMode('TUI')}>
              <StrokeIcon path={modeIconPaths.TUI} size={18} />
              確認
            </button>
          </div>
        )}
        {!loading && !agent.paused && waitingForTuiDraft.value && (
          <div class="live-status" role="status">
            <span>TUI の書きかけを確認してください</span>
            <button type="button" class="open-tui" onClick={() => setConversationMode('TUI')}>
              <StrokeIcon path={modeIconPaths.TUI} size={18} />
              確認
            </button>
          </div>
        )}
        {!loading && stopped.value && !agent.paused && (
          <div class="live-status stopped-status" role="status">
            <span class="agent-status" data-status="stopped">
              未起動
            </span>
            <span class="stopped-caption">前回の会話</span>
            <button type="button" class="resume-agent" onClick={() => void startAgent(agent.id)}>
              <StrokeIcon path="M6 4l14 8-14 8V4Z" size={16} />
              起動して再開
            </button>
          </div>
        )}
        <ConversationAlert />
        <Composer
          showPaused={!loading && !!agent.paused}
          agent={agent}
          hidden={composerHidden}
          busy={busy || blocked.value}
          stop={canStop ? stopMessage : undefined}
          stopping={stopping.value || sendingNow.value}
          disabled={sendDisabled}
          submit={submit}
        />
      </div>
      {mode === 'TUI' &&
        (restarting || startingAgent ? (
          <div class="working history-notice" role="status">
            <span class="live-label">{restarting ? '再起動中…' : '起動中…'}</span>
          </div>
        ) : (
          <TerminalView key={agent.id} agentId={agent.id} />
        ))}
    </section>
  )
}
