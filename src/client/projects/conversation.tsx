import { Dialog } from '../dialog'
import { memo } from 'hono/jsx/dom'
import { AgentMenu } from './agent-menu'
import { ImagePreview } from './image-preview'
import { Composer } from './composer'
import { ThreadList } from './thread-list'
import { Markdown } from './markdown'
import { useEffect, useRef, useState } from 'hono/jsx'
import { TerminalView } from './terminal'
import type { Agent } from '../../shared/project'
import { conversationMode, setConversationMode } from './projects-store'
import {
  type HistoryMessage,
  loadThreads,
  historyState,
  historyStatus,
  sending,
  sendMessage,
  sendError,
  working,
  stopping,
  stopMessage,
} from './history-store'

function HeaderIcon({ path }: { path: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  )
}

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

const clock = new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function AssistantBody({ message }: { message: HistoryMessage }) {
  return <Markdown text={message.content.value} />
}

function HistoryEnd({ last }: { last: HistoryMessage }) {
  const end = useRef<HTMLDivElement>(null)
  const text = last.content.value
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [last, text])
  return <div ref={end} />
}

const MessageItem = memo(({ message, name }: { message: HistoryMessage; name: string }) => (
  <article
    class={message.role === 'user' ? 'message user-message' : 'message'}
    aria-label={message.role === 'user' ? 'あなた' : name}
  >
    {message.role === 'user' ? (
      <>
        {!!message.images?.length && (
          <div class="message-images">
            {message.images.map((src, index) => (
              <ImagePreview key={index} src={src} index={index} />
            ))}
          </div>
        )}
        {message.content.value.trim() && <p>{message.content.value}</p>}
      </>
    ) : (
      <AssistantBody message={message} />
    )}
    <small>
      {message.timestampMs != null && clock.format(message.timestampMs)}
      {message.timestampMs != null && message.durationMs != null && ' · '}
      {message.durationMs != null && `${Math.floor(message.durationMs / 1000)}秒`}
    </small>
    {message.turnStatus === 'interrupted' && (
      <div class="turn-notice stop-divider">停止しました</div>
    )}
    {message.turnStatus === 'failed' && <div class="turn-notice">応答に失敗しました</div>}
  </article>
))

const History = memo(function History({ name }: { name: string }) {
  const history = historyState.value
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
      </div>
    )

  return (
    <>
      {history.map((message, i) => (
        <MessageItem key={i} message={message} name={name} />
      ))}
      <HistoryEnd last={history[history.length - 1]} />
    </>
  )
})

export function Conversation({ agent }: { agent: Agent & { projectId: string } }) {
  const [showThreads, setShowThreads] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const section = useRef<HTMLElement>(null)
  // ソフトキーボードが 100dvh に重なる端末でも送信ボタンを表示する。
  useEffect(() => {
    const viewport = window.visualViewport
    const element = section.current
    if (!viewport || !element) return
    const resize = () => {
      element.style.maxHeight = viewport.scale === 1 ? `${viewport.height}px` : ''
    }
    resize()
    viewport.addEventListener('resize', resize)
    return () => viewport.removeEventListener('resize', resize)
  }, [])
  function submit(text: string, files: File[] = []) {
    if (files.length || text.trim() !== '/resume') return sendMessage(text, files)
    setShowThreads(true)
    dialog.current?.showModal()
    void loadThreads()
    return true
  }
  const mode = agent.terminal ? conversationMode.value : 'GUI'
  const status = historyStatus.value
  const loading = !agent.terminal
    ? null
    : sending.value === 'new'
      ? '新しい会話を作成中…'
      : sending.value === 'resume'
        ? '会話を切り替え中…'
        : status === 'loading'
          ? '会話を読み込み中…'
          : null
  const needsTui = !!agent.terminal && status === 'tui'
  const busy = !!loading || !!sending.value
  const canStop = !!agent.terminal && (working.value || stopping.value)
  const sendDisabled = busy || canStop || (agent.terminal && status !== 'ready')
  return (
    <section class="conversation" ref={section}>
      <header class="conversation-header">
        <a class="back-to-projects" href="#" aria-label="プロジェクト一覧に戻る">
          <HeaderIcon path="M20 12H4m7-7-7 7 7 7" />
        </a>
        <h2 title={agent.name}>{agent.name}</h2>
        {agent.terminal && (
          <>
            <div
              hidden={mode !== 'GUI'}
              class="conversation-actions"
              role="group"
              aria-label="会話操作"
            >
              {actions.map(({ command, label, path }) => (
                <button
                  key={command}
                  type="button"
                  aria-label={label}
                  title={label}
                  disabled={busy || canStop}
                  onClick={() => void submit(command)}
                >
                  <HeaderIcon path={path} />
                </button>
              ))}
            </div>
            <div class="agent-controls">
              <AgentMenu
                worktreeId={agent.worktreeId}
                projectId={agent.projectId}
                agentId={agent.id}
                name={agent.name}
                busy={canStop}
              />
              <div class="mode-switch" role="group" aria-label="表示モード">
                {(['GUI', 'TUI'] as const).map((option) => (
                  <button
                    key={option}
                    aria-label={option}
                    title={option}
                    type="button"
                    aria-pressed={mode === option ? 'true' : 'false'}
                    onClick={() => setConversationMode(option)}
                  >
                    <HeaderIcon
                      path={
                        option === 'GUI'
                          ? 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Z M8 9h8 M8 13h5'
                          : 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M7 9l3 3-3 3 M13 15h4'
                      }
                    />
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </header>
      {agent.terminal && (
        <Dialog dialogRef={dialog} title="会話履歴" onClose={() => setShowThreads(false)}>
          {showThreads && <ThreadList close={() => dialog.current?.close()} />}
        </Dialog>
      )}
      <div class="chat" hidden={mode !== 'GUI'}>
        <div class="messages">
          {loading ? (
            <div class="working history-notice" role="status">
              {loading}
            </div>
          ) : agent.terminal ? (
            <History name={agent.name} />
          ) : (
            <p>何をお手伝いしましょうか？</p>
          )}
        </div>
        {!loading && canStop && (
          <div class="working" role="status">
            {stopping.value ? '停止中…' : '処理中…'}
          </div>
        )}
        {agent.terminal && sendError.value && <p role="alert">{sendError.value}</p>}
        <Composer
          agent={agent}
          hidden={!!loading || needsTui}
          busy={busy}
          stop={canStop ? stopMessage : undefined}
          stopping={stopping.value}
          disabled={!!sendDisabled}
          submit={(text, files) => !agent.terminal || submit(text, files)}
        />
      </div>
      {mode === 'TUI' && <TerminalView key={agent.id} agentId={agent.id} />}
    </section>
  )
}
