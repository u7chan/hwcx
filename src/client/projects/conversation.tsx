import { Markdown } from './markdown'
import { useEffect, useRef } from 'hono/jsx'
import { TerminalView } from './terminal'
import type { Agent } from '../../shared/project'
import { conversationMode, setConversationMode } from './projects-store'
import { historyState, sending, sendMessage, sendError, working } from './history-store'

const clock = new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function History() {
  const history = historyState.value
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [history])
  if (typeof history === 'string') return <p>{history}</p>
  if (!history.length) return <p>会話履歴はありません。</p>

  return (
    <>
      {history.map((message, i) => (
        <article
          key={i}
          class={message.role === 'user' ? 'message user-message' : 'message'}
          aria-label={message.role === 'user' ? 'あなた' : 'Codex'}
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
  const mode = agent.terminal ? conversationMode.value : 'GUI'
  const busy = agent.terminal && !!sending.value
  return (
    <section class="conversation">
      <a class="back-to-projects" href="#">
        ← プロジェクト一覧
      </a>
      <header class="conversation-header">
        <h2>{agent.name}</h2>
        {agent.terminal && (
          <div role="group" aria-label="表示モード">
            {mode === 'GUI' &&
              (['/new', '/resume'] as const).map((command) => (
                <button
                  key={command}
                  type="button"
                  disabled={busy || working.value}
                  onClick={() => void sendMessage(command)}
                >
                  {command}
                </button>
              ))}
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
        )}
      </header>
      <div class="chat" hidden={mode !== 'GUI'}>
        <div class="messages">
          {agent.terminal ? <History /> : <p>何をお手伝いしましょうか？</p>}
        </div>
        {agent.terminal && (working.value || sending.value === 'new') && (
          <div class="working" role="status">
            {sending.value === 'new' ? '新しい会話を作成中…' : '処理中…'}
          </div>
        )}
        {agent.terminal && sendError.value && <p role="alert">{sendError.value}</p>}
        <form
          key={agent.id}
          class="composer"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = event.currentTarget as HTMLFormElement
            const text = new FormData(form).get('text') as string
            if (!agent.terminal || (await sendMessage(text))) form.reset()
          }}
        >
          <textarea
            name="text"
            rows={2}
            readOnly={busy}
            aria-label="メッセージ"
            placeholder="メッセージを入力"
          />
          <button
            type="submit"
            disabled={busy || (agent.terminal && !Array.isArray(historyState.value))}
          >
            {busy && sending.value === 'message' ? '送信中…' : '送信'}
          </button>
        </form>
      </div>
      {mode === 'TUI' && <TerminalView />}
    </section>
  )
}
