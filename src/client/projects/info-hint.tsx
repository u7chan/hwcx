import { useEffect, useRef, useState } from 'hono/jsx'
import type { Child } from 'hono/jsx'

export function InfoHint({
  copyValue,
  label,
  heading,
  children,
  details,
}: {
  copyValue?: string
  label: string
  heading?: string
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
    if (!copyValue) return
    try {
      await navigator.clipboard.writeText(copyValue)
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
      class={copyValue ? 'model-hint' : 'model-hint context-hint'}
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
        aria-label={heading ? heading + ' の' + label + 'を表示' : undefined}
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
        aria-label={label}
        aria-hidden={String(!open)}
        data-open={String(!!open)}
      >
        {copyValue ? (
          <>
            <span>
              {heading && <strong>{heading}</strong>}
              <code>{copyValue}</code>
            </span>
            <button
              type="button"
              tabIndex={open ? 0 : -1}
              data-copied={String(copied)}
              aria-label={copied ? 'コピーしました' : label + 'をコピー'}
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
