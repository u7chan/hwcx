import { ImagePreview } from './image-preview'
import { Composer } from './composer'
import { ThreadList } from './thread-list'
import { Markdown } from './markdown'
import { useEffect, useRef, useState } from 'hono/jsx'
import { TerminalView } from './terminal'
import type { Agent } from '../../shared/project'
import {
  getSelectedAgent,
  changeAgentState,
  renameAgent,
  conversationMode,
  setConversationMode,
} from './projects-store'
import {
  loadThreads,
  historyState,
  sending,
  sendMessage,
  sendError,
  working,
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

const clock = new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function History({ name }: { name: string }) {
  const history = historyState.value
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [history])
  if (history === null) return null
  if (typeof history === 'string') return <p>{history}</p>
  if (!Array.isArray(history) || !history.length)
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
        <article
          key={i}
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
              {message.text.trim() && <p>{message.text}</p>}
            </>
          ) : (
            <Markdown text={message.text} />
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
      ))}
      <div ref={end} />
    </>
  )
}

function AgentMenu({ name, busy }: { name: string; busy: boolean }) {
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const rename = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLDialogElement>(null)

  function open(dialog: HTMLDialogElement | null) {
    menu.current?.hidePopover()
    setWarning('')
    setError('')
    if (input.current) input.current.value = name
    dialog?.showModal()
  }

  return (
    <>
      <button
        type="button"
        class="agent-options"
        aria-label="エージェント操作"
        popovertarget="agent-menu"
        onClick={(event) => {
          const rect = (event.currentTarget as HTMLButtonElement).getBoundingClientRect()
          if (menu.current) {
            menu.current.style.top = rect.bottom + 'px'
            menu.current.style.right = Math.min(innerWidth - rect.right, innerWidth - 180) + 'px'
          }
        }}
      >
        ⋯
      </button>
      <div id="agent-menu" popover="auto" ref={menu}>
        <button type="button" onClick={() => open(rename.current)}>
          名前を変更
        </button>
        <button type="button" onClick={() => open(close.current)}>
          閉じる
        </button>
      </div>
      <dialog class="agent-dialog" ref={rename} aria-labelledby="rename-title">
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (!input.current || saving) return
            const value = input.current.value.trim()
            if (!value) return setError('名前を入力してください')
            setSaving(true)
            const message = await renameAgent(value)
            setSaving(false)
            setError(message)
            if (!message) rename.current?.close()
          }}
        >
          <strong id="rename-title">エージェント名を変更</strong>
          <input
            aria-label="エージェント名"
            ref={input}
            maxLength={64}
            required
            disabled={saving}
          />
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => rename.current?.close()}>
              キャンセル
            </button>
            <button disabled={saving}>{saving ? '保存中…' : '保存'}</button>
          </footer>
        </form>
      </dialog>
      <dialog
        class="agent-dialog"
        ref={close}
        aria-labelledby="close-title"
        onCancel={(event: Event) => {
          if (saving) event.preventDefault()
        }}
      >
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            const agent = getSelectedAgent()
            if (!agent || saving) return
            setSaving(true)
            const result = await changeAgentState(
              agent.projectId,
              agent.id,
              'close',
              warning || (busy ? 'working' : ''),
            )
            setSaving(false)
            setWarning(result.warning ?? '')
            setError(result.error)
          }}
        >
          <strong id="close-title">エージェントを閉じる</strong>
          <span>「{name}」を閉じますか？</span>
          <small>端末を終了します。会話履歴と設定は残り、「＋」から再開できます。</small>
          {warning === 'blocked' ? (
            <span role="alert">確認待ちの操作があります。回答せずに終了しますか？</span>
          ) : (
            (busy || warning === 'working') && (
              <span role="alert">実行中の作業が中断されます。</span>
            )
          )}
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => close.current?.close()}>
              キャンセル
            </button>
            <button class="danger" disabled={saving}>
              {saving ? '終了中…' : '閉じる'}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  )
}

export function Conversation({ agent }: { agent: Agent }) {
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
    dialog.current?.showModal()
    void loadThreads()
    return true
  }
  const mode = agent.terminal ? conversationMode.value : 'GUI'
  const history = historyState.value
  const loading = !agent.terminal
    ? null
    : sending.value === 'new'
      ? '新しい会話を作成中…'
      : sending.value === 'resume'
        ? '会話を切り替え中…'
        : history === null
          ? '会話を読み込み中…'
          : null
  const needsTui =
    !!agent.terminal && history !== null && typeof history === 'object' && !Array.isArray(history)
  const busy = !!loading || !!sending.value
  const canStop = !!agent.terminal && (working.value || stopping.value)
  const sendDisabled = busy || canStop || (agent.terminal && !Array.isArray(historyState.value))
  return (
    <section class="conversation" ref={section}>
      <a class="back-to-projects" href="#">
        ← プロジェクト一覧
      </a>
      <header class="conversation-header">
        <h2>{agent.name}</h2>
        {agent.terminal && (
          <>
            {mode === 'GUI' && (
              <div class="conversation-actions" role="group" aria-label="会話操作">
                {actions.map(({ command, label, path }) => (
                  <button
                    key={command}
                    type="button"
                    aria-label={label}
                    title={label}
                    disabled={busy || canStop}
                    onClick={() => void submit(command)}
                  >
                    <svg
                      width="22"
                      height="22"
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
                  </button>
                ))}
              </div>
            )}
            <div class="agent-controls">
              <AgentMenu name={agent.name} busy={canStop} />
              <div role="group" aria-label="表示モード">
                {(['GUI', 'TUI'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={mode === option ? 'true' : 'false'}
                    onClick={() => setConversationMode(option)}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </header>
      {agent.terminal && (
        <dialog class="thread-dialog" aria-label="会話履歴" ref={dialog}>
          <ThreadList close={() => dialog.current?.close()} />
        </dialog>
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
