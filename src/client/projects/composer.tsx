import { useRef, useState } from 'hono/jsx'

function MockModelInfo() {
  return (
    <div class="model-info">
      <span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M22.282 9.821a6 6 0 0 0-.516-4.91 6.05 6.05 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a6 6 0 0 0-3.998 2.9 6.05 6.05 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.05 6.05 0 0 0 6.515 2.9A6 6 0 0 0 13.26 24a6.06 6.06 0 0 0 5.772-4.206 6 6 0 0 0 3.997-2.9 6.06 6.06 0 0 0-.747-7.073M13.26 22.43a4.48 4.48 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.8.8 0 0 0 .392-.681v-6.737l2.02 1.168a.07.07 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494M3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.77.77 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646M2.34 7.896a4.5 4.5 0 0 1 2.366-1.973V11.6a.77.77 0 0 0 .388.677l5.815 3.355-2.02 1.168a.08.08 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872m16.597 3.855-5.833-3.387L15.119 7.2a.08.08 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667m2.01-3.023-.141-.085-4.774-2.782a.78.78 0 0 0-.785 0L9.409 9.23V6.897a.07.07 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.8.8 0 0 0-.393.681zm1.097-2.365 2.603-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
        </svg>
        gpt-6.3-astra <span class="effort">low</span>
      </span>
      <span>
        <progress aria-label="Context" value={12} max={100} />
        12% (118k / 1M)
      </span>
    </div>
  )
}

type Props = {
  hidden: boolean
  busy: boolean
  stop?: () => void
  stopping: boolean
  disabled: boolean
  submit: (text: string) => boolean | Promise<boolean>
}

export function Composer({ hidden, busy, disabled, stop, stopping, submit }: Props) {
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
      <MockModelInfo />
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
