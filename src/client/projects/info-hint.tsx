import { Fragment, useEffect, useRef, useState } from 'hono/jsx'
import type { Child } from 'hono/jsx'
import { CopyButton } from './copy-button'
import './info-hint.css'

export function InfoHint({
  copyValues,
  children,
  details,
  onOpen,
}: {
  copyValues?: string[]
  children: () => Child
  details?: (close: () => void) => Child
  onOpen?: () => void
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
      event.preventDefault()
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
    <span class={copyValues ? 'model-hint' : 'model-hint context-hint'} ref={root}>
      <button
        type="button"
        class="model-trigger"
        aria-expanded={String(open)}
        onClick={(event) => {
          const trigger = event.currentTarget as HTMLButtonElement
          if (!open && root.current)
            root.current.dataset.below = String(
              trigger.getBoundingClientRect().top < innerHeight / 2,
            )
          if (!open) onOpen?.()
          setOpen(!open)
        }}
      >
        {children()}
      </button>
      <span
        class="model-panel"
        role="group"
        tabIndex={-1}
        aria-hidden={String(!open)}
        data-open={String(open)}
      >
        {copyValues?.map((value) => (
          <Fragment key={value}>
            <code>{value}</code>
            <CopyButton text={value} tabIndex={open ? 0 : -1} />
          </Fragment>
        ))}
        {details?.(() => setOpen(false))}
      </span>
    </span>
  )
}
