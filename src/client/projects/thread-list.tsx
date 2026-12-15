import {
  blocked,
  canSwitchConversation,
  currentThread,
  sendMessage,
  threads,
  working,
  sending,
} from './history-store'
import { Spinner } from './status-icon'
import { StrokeIcon } from './stroke-icon'
import './thread-list.css'

const date = new Intl.DateTimeFormat('ja-JP', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function shortTokens(tokens: number) {
  return tokens < 1000 ? String(tokens) : Math.round(tokens / 1000) + 'k'
}

export function ThreadList({ close }: { close: () => void }) {
  const list = threads.value
  const prefix = currentThread.value
  if (list === null)
    return (
      <div role="status">
        <Spinner label="読み込み中" size={24} />
      </div>
    )
  return (
    <div class="thread-list">
      {typeof list === 'string' ? (
        <p role="status">{list}</p>
      ) : !list.length ? (
        <p>会話履歴はありません。</p>
      ) : (
        list.map((thread) => {
          const current = !!prefix && thread.id.startsWith(prefix)
          return (
            <button
              key={thread.id}
              type="button"
              class="thread-row"
              aria-current={current ? 'true' : undefined}
              disabled={
                !!sending.value || working.value || blocked.value || !canSwitchConversation.value
              }
              onClick={() => {
                close()
                if (!current) void sendMessage('/resume ' + thread.id)
              }}
            >
              <span>
                {current && (
                  <StrokeIcon
                    size={18}
                    path="M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM8 12.5l2.5 2.5L16 9.5"
                  />
                )}
                {thread.title}
              </span>
              <small>{date.format(thread.updatedAt * 1000)}</small>
              <span class="thread-stats">
                <span>{thread.turns} ターン</span>
                {thread.contextTokens !== null && (
                  <span>文脈 {shortTokens(thread.contextTokens)}</span>
                )}
              </span>
            </button>
          )
        })
      )}
    </div>
  )
}
