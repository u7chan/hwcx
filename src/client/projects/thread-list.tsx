import { currentThread, sendMessage, threads, working, sending } from './history-store'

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
              disabled={!!sending.value || working.value}
              onClick={() => {
                close()
                if (!current) void sendMessage('/resume ' + thread.id)
              }}
            >
              <span>
                {current && '● '}
                {thread.title}
              </span>
              <small>{date.format(thread.updatedAt * 1000)}</small>
              <span class="thread-stats">
                <span>{thread.turns} ターン</span>
                {thread.contextTokens !== null && (
                  <span>{shortTokens(thread.contextTokens)} tokens</span>
                )}
              </span>
            </button>
          )
        })
      )}
    </div>
  )
}
