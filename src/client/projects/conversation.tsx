import { ThreadList } from './thread-list'
import { Markdown } from './markdown'
import { useEffect, useRef } from 'hono/jsx'
import { TerminalView } from './terminal'
import type { Agent } from '../../shared/project'
import { conversationMode, setConversationMode } from './projects-store'
import {
  loadThreads,
  historyState,
  sending,
  sendMessage,
  sendError,
  working,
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
          {message.role === 'user' ? <p>{message.text}</p> : <Markdown text={message.text} />}
          <small>
            {message.timestampMs != null && clock.format(message.timestampMs)}
            {message.timestampMs != null && message.durationMs != null && ' · '}
            {message.durationMs != null && `${Math.floor(message.durationMs / 1000)}秒`}
          </small>
        </article>
      ))}
      <div ref={end} />
    </>
  )
}

export function Conversation({ agent }: { agent: Agent }) {
  const dialog = useRef<HTMLDialogElement>(null)
  function submit(text: string) {
    if (text.trim() !== '/resume') return sendMessage(text)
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
  const sendDisabled = busy || (agent.terminal && !Array.isArray(historyState.value))
  return (
    <section class="conversation">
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
                    disabled={busy || working.value}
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
        {agent.terminal && !loading && working.value && (
          <div class="working" role="status">
            処理中…
          </div>
        )}
        {agent.terminal && sendError.value && <p role="alert">{sendError.value}</p>}
        <form
          key={agent.id}
          hidden={!!loading || needsTui}
          class="composer"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = event.currentTarget as HTMLFormElement
            const text = new FormData(form).get('text') as string
            if (!agent.terminal || (await submit(text))) form.reset()
          }}
        >
          <textarea
            name="text"
            rows={2}
            readOnly={busy}
            onKeyDown={(event) => {
              if (
                event.key !== 'Enter' ||
                event.shiftKey ||
                event.isComposing ||
                event.keyCode === 229 ||
                window.matchMedia('(pointer: coarse)').matches
              )
                return

              event.preventDefault()
              if (!sendDisabled && !event.repeat) {
                ;(event.currentTarget as HTMLTextAreaElement).form?.requestSubmit()
              }
            }}
            aria-label="メッセージ"
            placeholder="メッセージを入力"
          />
          <button type="submit" disabled={sendDisabled}>
            {busy && sending.value === 'message' ? '送信中…' : '送信'}
          </button>
        </form>
      </div>
      {mode === 'TUI' && <TerminalView key={agent.id} cli={agent.id} />}
    </section>
  )
}
