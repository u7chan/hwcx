import { showToolCalls } from '../settings/display-store'
import { Dialog } from '../dialog'
import { memo } from 'hono/jsx/dom'
import { AgentMenu } from './agent-menu'
import { ImagePreview } from './image-preview'
import { PageButtons, PagePreview } from './page-preview'
import { Composer } from './composer'
import { ThreadList } from './thread-list'
import { Markdown } from './markdown'
import { useEffect, useRef, useState } from 'hono/jsx'
import { TerminalView } from './terminal'
import { StrokeIcon, fileIconPath } from './stroke-icon'
import { CopyButton } from './copy-button'
import { AttentionIcon } from './status-icon'
import type { Agent } from '../../shared/project'
import { conversationMode, restartingAgentIds, setConversationMode } from './projects-store'
import {
  type HistoryMessage,
  loadThreads,
  historyState,
  historyStatus,
  queuedMessages,
  starting,
  sending,
  sendMessage,
  sendError,
  working,
  blocked,
  canSwitchConversation,
  workingSinceMs,
  stopping,
  stopMessage,
} from './history-store'

const actions = [
  {
    command: '/new',
    label: '新しい会話',
    path: 'M11 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-5 M17.5 3.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z',
  },
  {
    command: '/resume',
    label: '履歴から会話を再開',
    path: 'M3 4v5h5 M3.5 9a9 9 0 1 1 0 6 M12 7v5l3.5 2',
  },
]

const modeIconPaths = {
  GUI: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Z M8 9h8 M8 13h5',
  TUI: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M7 9l3 3-3 3 M13 15h4',
}

const clock = new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function formatElapsed(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const seconds = total % 60
  const minutes = Math.floor(total / 60) % 60
  const hours = Math.floor(total / 3600)
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

function Elapsed({ sinceMs }: { sinceMs: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <span class="elapsed">{formatElapsed(now - sinceMs)}</span>
}

function AssistantBody({ message }: { message: HistoryMessage }) {
  return (
    <>
      <Markdown text={message.content.value} reveal={message.reveal} />
      {!!message.images?.length && (
        <div class="message-images generated-images">
          {message.images.map((src, index) => (
            <ImagePreview key={index} src={src} alt={`生成画像${index + 1}`} />
          ))}
        </div>
      )}
      {!!message.pages?.length && <PageButtons paths={message.pages} />}
    </>
  )
}

function HistoryEnd({ last }: { last: HistoryMessage }) {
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
  const text = last.content.value
  const queued = queuedMessages.value
  useEffect(() => {
    const lastMessage = lastMessageEnd.current?.previousElementSibling
    const target = last.reveal ? lastMessage : end.current
    target?.scrollIntoView({ block: 'nearest' })
  }, [last, text])
  useEffect(() => {
    if (queued.length) end.current?.scrollIntoView({ block: 'nearest' })
  }, [queued.length])
  return (
    <>
      <div ref={lastMessageEnd} />
      {queued.map((message, i) => (
        <MessageItem key={i} message={message} />
      ))}
      <div ref={end} />
      <div class="jump-to-bottom">
        <button
          type="button"
          disabled={!showJump}
          title="一番下へ"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => end.current?.scrollIntoView({ block: 'end' })}
        >
          <StrokeIcon path="M12 4v16m-7-7 7 7 7-7" size={22} />
        </button>
      </div>
    </>
  )
}

function messageClass(message: HistoryMessage) {
  if (message.role === 'user')
    return message.queued ? 'message user-message queued-message' : 'message user-message'
  if (message.role === 'command')
    return message.ranBy === 'user'
      ? 'message command-message user-command'
      : 'message command-message'
  return 'message'
}

function CommandBody({ message }: { message: HistoryMessage }) {
  return (
    <details data-failed={message.commandFailed}>
      <summary
        onClick={(event) => {
          if (!event.detail || !(event.currentTarget instanceof HTMLElement)) return
          const selection = window.getSelection()
          if (
            selection &&
            !selection.isCollapsed &&
            selection.containsNode(event.currentTarget, true)
          )
            event.preventDefault()
        }}
      >
        <StrokeIcon path="m9 6 6 6-6 6" size={14} strokeWidth={2.2} />
        {!message.slashCommand && '$ '}
        {message.content.value}
      </summary>
      {message.output && <pre>{message.output}</pre>}
      {message.outputUnrecorded && (
        <p class="unrecorded-output">Antigravity は出力を記録しないため、TUI で確認してください</p>
      )}
    </details>
  )
}

function TurnNotice({ message }: { message: HistoryMessage }) {
  return (
    <>
      {message.turnEndStatus === 'interrupted' && (
        <div class="turn-notice history-divider">停止しました</div>
      )}
      {message.turnEndStatus === 'failed' && <div class="turn-notice">応答に失敗しました</div>}
    </>
  )
}

const MessageItem = memo(({ message }: { message: HistoryMessage }) => (
  <article class={messageClass(message)}>
    {message.role === 'compaction' ? (
      <div class="turn-notice history-divider">コンテキストを圧縮しました</div>
    ) : message.role === 'command' ? (
      <CommandBody message={message} />
    ) : message.role === 'user' ? (
      <>
        {!!message.images?.length && (
          <div class="message-images">
            {message.images.map((src, index) => (
              <ImagePreview key={index} src={src} alt={`添付画像${index + 1}`} />
            ))}
          </div>
        )}
        {!!message.files?.length && (
          <ul class="message-files">
            {message.files.map((name, index) => (
              <li key={index} class="file-chip">
                <StrokeIcon path={fileIconPath} size={18} />
                <span>{name}</span>
              </li>
            ))}
          </ul>
        )}
        {message.content.value.trim() && <p>{message.content.value}</p>}
      </>
    ) : (
      <AssistantBody message={message} />
    )}
    {message.role !== 'command' && message.role !== 'compaction' && (
      <div class="message-meta">
        <small>
          {message.queued
            ? '待機中'
            : message.timestampMs != null && clock.format(message.timestampMs)}
          {message.durationMs != null &&
            (message.timestampMs != null
              ? `（${Math.floor(message.durationMs / 1000)}秒）`
              : `${Math.floor(message.durationMs / 1000)}秒`)}
        </small>
        {message.content.value.trim() && <CopyButton text={message.content.value} />}
      </div>
    )}
    <TurnNotice message={message} />
  </article>
))

const History = memo(function History() {
  const history = historyState.value
  const showTools = showToolCalls.value
  if (history === null) return null
  if (typeof history === 'string') return <p>{history}</p>
  if (!Array.isArray(history) || !history.length)
    return (
      <div
        class={Array.isArray(history) ? 'history-notice empty-history' : 'history-notice'}
        role="status"
      >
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
          {Array.isArray(history) ? (
            <path d="M6 3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-9l-6 4V6a3 3 0 0 1 3-3Z M8 9h8 M8 13h5" />
          ) : (
            <>
              <rect x="2" y="4" width="20" height="16" rx="3" />
              <path d="m6 9 3 3-3 3m6 0h5" />
            </>
          )}
        </svg>
        <span>{Array.isArray(history) ? '会話履歴はありません。' : history.tuiNotice}</span>
        {!Array.isArray(history) && (
          <button type="button" class="open-tui" onClick={() => setConversationMode('TUI')}>
            <StrokeIcon path={modeIconPaths.TUI} size={18} />
            {history.stopped ? '起動' : '確認'}
          </button>
        )}
      </div>
    )

  return (
    <>
      {history.map((message, i) => {
        if (!showTools && message.ranBy === 'agent') return <TurnNotice key={i} message={message} />
        return <MessageItem key={i} message={message} />
      })}
      <HistoryEnd last={history[history.length - 1]} />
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

export function Conversation({ agent }: { agent: Agent & { projectId: string } }) {
  const [showThreads, setShowThreads] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const section = useRef<HTMLElement>(null)
  useKeepAboveSoftKeyboard(section)
  function submit(text: string, files: File[] = []) {
    if (working.value || files.length || text.trim() !== '/resume') return sendMessage(text, files)
    setShowThreads(true)
    dialog.current?.showModal()
    void loadThreads()
    return true
  }
  const mode = conversationMode.value
  const status = historyStatus.value
  const restarting = restartingAgentIds.value.has(agent.id)
  const loading = restarting
    ? '再起動中…'
    : sending.value === 'new'
      ? '新しい会話を作成中…'
      : sending.value === 'resume'
        ? '会話を切り替え中…'
        : status === 'loading'
          ? starting.value
            ? '起動中…'
            : '会話を読み込み中…'
          : null
  const needsTui = status === 'tui'
  const busy = !!loading || !!sending.value
  const canStop = working.value || stopping.value
  const sendDisabled = busy || stopping.value || blocked.value || status !== 'ready'
  return (
    <section class="conversation" ref={section}>
      <header class="conversation-header">
        <a class="back-to-projects" href="#">
          <StrokeIcon path="M20 12H4m7-7-7 7 7 7" />
        </a>
        <h2 title={agent.name}>{agent.name}</h2>
        <div hidden={mode !== 'GUI'} class="conversation-actions" role="group">
          {actions.map(({ command, label, path }) => (
            <button
              key={command}
              type="button"
              title={label}
              disabled={busy || canStop || blocked.value || !canSwitchConversation.value}
              onClick={() => void submit(command)}
            >
              <StrokeIcon path={path} />
            </button>
          ))}
        </div>
        <div class="agent-controls">
          <div class="mode-switch" role="group">
            {(['GUI', 'TUI'] as const).map((option) => (
              <button
                key={option}
                title={option}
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
            name={agent.name}
            busy={canStop}
            restartable={mode === 'TUI' || !(busy || canStop || blocked.value)}
          />
        </div>
      </header>
      <Dialog
        dialogRef={dialog}
        title="会話履歴"
        closesOnOutsideTap
        onClose={() => setShowThreads(false)}
      >
        {showThreads && <ThreadList close={() => dialog.current?.close()} />}
      </Dialog>
      <PagePreview />
      <div class="chat" hidden={mode !== 'GUI'}>
        <div class="messages">
          {loading ? (
            <div class="working history-notice" role="status">
              {loading}
            </div>
          ) : (
            <History />
          )}
        </div>
        {!loading && canStop && (
          <div class="live-status" role="status">
            <span class="typing">
              <span />
              <span />
              <span />
            </span>
            <span class="live-label">{stopping.value ? '停止中…' : '処理中…'}</span>
            {workingSinceMs.value != null && <Elapsed sinceMs={workingSinceMs.value} />}
          </div>
        )}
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
        {sendError.value && <p role="alert">{sendError.value}</p>}
        <Composer
          agent={agent}
          hidden={!!loading || needsTui}
          busy={busy || blocked.value}
          stop={canStop ? stopMessage : undefined}
          stopping={stopping.value}
          disabled={sendDisabled}
          submit={submit}
        />
      </div>
      {mode === 'TUI' &&
        (restarting ? (
          <div class="working history-notice" role="status">
            再起動中…
          </div>
        ) : (
          <TerminalView key={agent.id} agentId={agent.id} />
        ))}
    </section>
  )
}
