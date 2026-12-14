import { useRef, useState } from 'hono/jsx'

import type { Agent } from '../../shared/project'
import { AntigravityIcon, ClaudeIcon, CodexIcon } from './provider-icons'

function MockModelInfo({ agent }: { agent: Agent }) {
  return (
    <div class="model-info">
      <span>
        {agent.id === 'claude' ? (
          <>
            <ClaudeIcon />
            {agent.name}
          </>
        ) : agent.id === 'agy' ? (
          <>
            <AntigravityIcon />
            {agent.name}
          </>
        ) : (
          <>
            <CodexIcon />
            gpt-6.3-astra <span class="effort">low</span>
          </>
        )}
      </span>
      <span>
        <progress aria-label="Context" value={12} max={100} />
        12% (118k / 1M)
      </span>
    </div>
  )
}

type Props = {
  agent: Agent
  hidden: boolean
  busy: boolean
  stop?: () => void
  stopping: boolean
  disabled: boolean
  submit: (text: string) => boolean | Promise<boolean>
}

export function Composer({ agent, hidden, busy, disabled, stop, stopping, submit }: Props) {
  const input = useRef<HTMLTextAreaElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [empty, setEmpty] = useState(true)

  return (
    <form
      hidden={hidden}
      class={expanded ? 'composer expanded' : 'composer'}
      onSubmit={async (event) => {
        event.preventDefault()
        const field = input.current
        if (!field || disabled || !field.value.trim()) return
        if (await submit(field.value)) {
          field.value = ''
          setEmpty(true)
          setExpanded(false)
        }
      }}
    >
      <textarea
        ref={input}
        name="text"
        rows={1}
        readOnly={busy}
        aria-label="メッセージ"
        placeholder="メッセージを入力"
        onInput={() => setEmpty(!input.current?.value.trim())}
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
          if (!event.repeat) input.current?.form?.requestSubmit()
        }}
      />
      <button
        type="button"
        class="expand"
        aria-label={expanded ? '入力欄を縮小' : '入力欄を拡大'}
        aria-expanded={expanded}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          setExpanded(!expanded)
          input.current?.focus({ preventScroll: true })
        }}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path
            d={
              expanded
                ? 'M21 3l-7 7m0-6v6h6M3 21l7-7m-6 0h6v6'
                : 'M14 10l7-7m-6 0h6v6M10 14l-7 7m0-6v6h6'
            }
          />
        </svg>
      </button>
      <MockModelInfo agent={agent} />
      {stop ? (
        <button
          key="stop"
          type="button"
          class="send"
          aria-label="応答を停止"
          disabled={stopping}
          onClick={stop}
        >
          <svg width="14" height="14" aria-hidden="true">
            <rect width="14" height="14" rx="2" fill="currentColor" />
          </svg>
        </button>
      ) : (
        <button
          key="send"
          type="submit"
          class="send"
          aria-label={busy ? '送信中' : '送信'}
          disabled={disabled || empty}
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M12 21V3m-7 7 7-7 7 7" />
          </svg>
        </button>
      )}
    </form>
  )
}
