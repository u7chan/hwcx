import { imageTypes, maxImages, maxImageBytes } from '../../shared/images'
import { useEffect, useRef, useState } from 'hono/jsx'
import type { Child } from 'hono/jsx'
import type { Agent } from '../../shared/project'
import { contextUsage, modelInfo } from './history-store'
import { AntigravityIcon, ClaudeIcon, CodexIcon } from './provider-icons'

function InfoHint({
  info,
  children,
  details,
}: {
  info?: NonNullable<typeof modelInfo.value>
  children: () => Child
  details?: () => Child
}) {
  const root = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState<'hover' | 'tap' | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])
  useEffect(() => {
    if (!open) return
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(null)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (root.current?.contains(document.activeElement))
        root.current.querySelector('button')?.focus()
      setOpen(null)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  async function copy() {
    if (!info) return
    try {
      await navigator.clipboard.writeText(info.id)
      setCopied(true)
    } catch {
      // HTTP origins may not expose the Clipboard API.
      const code = root.current?.querySelector('code')
      const selection = window.getSelection()
      if (!code || !selection) return
      selection.selectAllChildren(code)
      if (document.execCommand('copy')) {
        selection.removeAllRanges()
        setCopied(true)
      }
    }
  }
  return (
    <span
      class={info ? 'model-hint' : 'model-hint context-hint'}
      ref={root}
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse' && !open) {
          setCopied(false)
          setOpen('hover')
        }
      }}
      onPointerLeave={() => {
        if (open === 'hover') setOpen(null)
      }}
    >
      <button
        type="button"
        class="model-trigger"
        aria-expanded={String(!!open)}
        onClick={() => {
          setCopied(false)
          setOpen(open === 'tap' ? null : 'tap')
        }}
      >
        {children()}
      </button>
      <span
        class="model-panel"
        role="group"
        aria-label={info ? 'モデル識別子' : 'コンテキストウィンドウ'}
        aria-hidden={String(!open)}
        data-open={String(!!open)}
      >
        {info ? (
          <>
            <code>{info.id}</code>
            <button
              type="button"
              tabIndex={open ? 0 : -1}
              data-copied={String(copied)}
              aria-label={copied ? 'コピーしました' : 'モデル識別子をコピー'}
              onClick={copy}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path class="copy-back" d="M15 5V4Q15 3 14 3H4Q3 3 3 4V14Q3 15 4 15H5" />
                <path
                  class="copy-front"
                  d="M8 10 Q8 8 10 8 L19 8 Q21 8 21 10 L21 19 Q21 21 19 21 L10 21 Q8 21 8 19 L8 10"
                />
                <path class="copy-check" d="M4 12 9 17 20 6" />
              </svg>
            </button>
          </>
        ) : (
          details?.()
        )}
      </span>
    </span>
  )
}

function ContextMeter() {
  const usage = contextUsage.value
  if (!usage) return null
  const { tokens, window, compactPercent } = usage
  const percent = Math.round(compactPercent ?? (tokens / window) * 100)
  const label = compactPercent == null ? 'コンテキスト使用率' : '自動圧縮のしきい値に対する使用率'
  return (
    <InfoHint
      details={() => (
        <>
          <strong>コンテキストウィンドウ</strong>
          <progress aria-label={label} value={percent} max={100} />
          {compactPercent != null && <strong>自動圧縮のしきい値の {percent}%</strong>}
          <span>使用中</span>
          <span>{tokens.toLocaleString('ja-JP')} tokens</span>
          <span>{compactPercent == null ? '上限' : 'モデル上限'}</span>
          <span>{window.toLocaleString('ja-JP')} tokens</span>
          {compactPercent == null && (
            <>
              <span>残り</span>
              <span>{Math.max(0, window - tokens).toLocaleString('ja-JP')} tokens</span>
            </>
          )}
        </>
      )}
    >
      {() => (
        <>
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="none"
            stroke-width="3"
            aria-hidden="true"
          >
            <circle cx="10" cy="10" r="8" stroke="#d5ddea" />
            <circle
              cx="10"
              cy="10"
              r="8"
              stroke="#3976e8"
              pathLength="100"
              stroke-dasharray={Math.min(100, percent) + ' 100'}
              transform="rotate(-90 10 10)"
            />
          </svg>
          <span aria-label={`${label} ${percent}%`}>{percent}%</span>
        </>
      )}
    </InfoHint>
  )
}

function ModelInfo({ agent }: { agent: Agent }) {
  const info = agent.terminal ? modelInfo.value : null
  const Icon = agent.id === 'claude' ? ClaudeIcon : agent.id === 'agy' ? AntigravityIcon : CodexIcon
  return (
    <div class="model-info">
      {info ? (
        <InfoHint key={info.id} info={info}>
          {() => (
            <>
              <Icon />
              {info.model}
              <span class="effort">{info.effort}</span>
            </>
          )}
        </InfoHint>
      ) : (
        <span>
          <Icon />
          {agent.name}
        </span>
      )}
      {agent.terminal && <ContextMeter />}
    </div>
  )
}

type Preview = { file: File; url: string; removing?: boolean }

type Props = {
  agent: Agent
  hidden: boolean
  busy: boolean
  stop?: () => void
  stopping: boolean
  disabled: boolean
  submit: (text: string, files: File[]) => boolean | Promise<boolean>
}

export function Composer({ agent, hidden, busy, disabled, stop, stopping, submit }: Props) {
  const input = useRef<HTMLTextAreaElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [empty, setEmpty] = useState(true)
  const viewer = useRef<HTMLDialogElement>(null)
  const [preview, setPreview] = useState('')
  const [images, setImages] = useState<Preview[]>([])
  const [notice, setNotice] = useState('')
  const urls = useRef(new Set<string>())
  useEffect(
    () => () => {
      for (const url of urls.current) URL.revokeObjectURL(url)
    },
    [],
  )
  function release(url: string) {
    URL.revokeObjectURL(url)
    urls.current.delete(url)
  }
  async function remove(image: Preview, element: HTMLElement) {
    setNotice('')
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setImages((list) =>
        list.map((item) => (item.url === image.url ? { ...item, removing: true } : item)),
      )
      await element
        .animate(
          [
            { transform: 'scale(1)', opacity: 1 },
            { transform: 'scale(.55)', opacity: 0 },
          ],
          { duration: 170, easing: 'ease-in', fill: 'forwards' },
        )
        .finished.catch(() => {})
    }
    setImages((list) => list.filter((item) => item.url !== image.url))
    release(image.url)
  }
  const removing = images.some((image) => image.removing)

  return (
    <form
      hidden={hidden}
      class={expanded ? 'composer expanded' : 'composer'}
      onSubmit={async (event) => {
        event.preventDefault()
        const field = input.current
        if (!field || disabled || removing || (!field.value.trim() && !images.length)) return
        if (
          await submit(
            field.value,
            images.map((image) => image.file),
          )
        ) {
          images.forEach((image) => release(image.url))
          setImages([])
          setNotice('')
          field.value = ''
          setEmpty(true)
          setExpanded(false)
        }
      }}
    >
      {(images.length > 0 || notice) && (
        <div class="attachments">
          {images.map((image, index) => (
            <div class="attachment" key={image.url}>
              <button
                type="button"
                class="thumbnail"
                disabled={busy || image.removing}
                aria-label={`画像${index + 1}を拡大`}
                aria-haspopup="dialog"
                onClick={() => {
                  setPreview(image.url)
                  viewer.current?.showModal()
                }}
              >
                <img src={image.url} alt="" />
              </button>
              <button
                type="button"
                class="remove-image"
                disabled={busy || image.removing}
                aria-label={`画像${index + 1}を削除`}
                onPointerDown={(event) => event.preventDefault()}
                onClick={(event) =>
                  remove(image, (event.currentTarget as HTMLButtonElement).parentElement!)
                }
              >
                ×
              </button>
            </div>
          ))}
          <dialog
            class="image-viewer"
            ref={viewer}
            aria-label="添付画像のプレビュー"
            onClose={() => setPreview('')}
            onClick={(event) => {
              if (event.target === viewer.current) viewer.current?.close()
            }}
          >
            <button
              type="button"
              aria-label="プレビューを閉じる"
              onClick={() => viewer.current?.close()}
            >
              ×
            </button>
            {preview && <img src={preview} alt="添付画像" />}
          </dialog>
          {notice && <small role="alert">{notice}</small>}
        </div>
      )}
      <textarea
        ref={input}
        name="text"
        rows={1}
        readOnly={busy}
        aria-label="メッセージ"
        placeholder="メッセージを入力"
        onPaste={(event) => {
          if (busy || !agent.terminal || !event.clipboardData) return
          const files = Array.from(event.clipboardData.files).filter((file) =>
            file.type.startsWith('image/'),
          )
          if (!files.length) {
            for (const item of Array.from(event.clipboardData.items)) {
              const file = item.getAsFile()
              if (file?.type.startsWith('image/')) files.push(file)
            }
          }
          if (!files.length) return
          event.preventDefault()
          const added: Preview[] = []
          let warning = ''
          for (const file of files) {
            if (images.length + added.length >= maxImages) {
              warning = `画像は最大${maxImages}枚までです`
              break
            }
            if (!imageTypes.includes(file.type) || !file.size || file.size > maxImageBytes) {
              warning = 'PNG・JPEG・WebP・GIF（1枚10MBまで）を貼り付けてください'
              continue
            }
            const url = URL.createObjectURL(file)
            urls.current.add(url)
            added.push({ url, file })
          }
          setNotice(warning)
          setImages([...images, ...added])
        }}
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
      <ModelInfo agent={agent} />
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
          disabled={disabled || removing || (empty && !images.length)}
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
