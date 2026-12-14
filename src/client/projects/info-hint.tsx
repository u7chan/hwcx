import { useEffect, useRef, useState } from 'hono/jsx'
import type { Child } from 'hono/jsx'
import { CopyButton } from './copy-button'

export function InfoHint({
  copyValue,
  heading,
  children,
  details,
}: {
  copyValue?: string
  heading?: string
  children: () => Child
  details?: () => Child
}) {
  const root = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (root.current?.contains(document.activeElement))
        root.current.querySelector('button')?.focus()
      setOpen(false)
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
  return (
    <span class={copyValue ? 'model-hint' : 'model-hint context-hint'} ref={root}>
      <button
        type="button"
        class="model-trigger"
        aria-expanded={String(open)}
        onClick={() => setOpen(!open)}
      >
        {children()}
      </button>
      <span class="model-panel" role="group" aria-hidden={String(!open)} data-open={String(open)}>
        {copyValue ? (
          <>
            <span>
              {heading && <strong>{heading}</strong>}
              <code>{copyValue}</code>
            </span>
            <CopyButton text={copyValue} tabIndex={open ? 0 : -1} />
          </>
        ) : (
          details?.()
        )}
      </span>
    </span>
  )
}
