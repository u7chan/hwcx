import { useEffect, useRef, useState } from 'hono/jsx'
import { CopyButton } from './copy-button'
import { requestQuote } from './quote-store'
import { selectionText } from './selection-text'
import { StrokeIcon } from './stroke-icon'
import './selection-toolbar.css'

const gapPx = 6

const closedToolbar = { open: false, left: 0, top: 0, markdown: '', plain: '' }

function selectedRange(messages: HTMLElement) {
  const selection = getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return
  const range = selection.getRangeAt(0)
  const selected = range.commonAncestorContainer
  if (!messages.contains(selected)) return
  const selectedElement = selected instanceof Element ? selected : selected.parentElement
  if (!selectedElement?.closest('.command-message')) return range
}

function positionAbove(range: Range, toolbar: HTMLElement, messages: HTMLElement) {
  const selected = range.getBoundingClientRect()
  const visible = messages.getBoundingClientRect()
  const centered = selected.left + selected.width / 2 - visible.left - toolbar.offsetWidth / 2
  const rightmost = messages.clientWidth - toolbar.offsetWidth - gapPx
  const above = selected.top - toolbar.offsetHeight - gapPx
  const onScreen = Math.min(Math.max(above, visible.top + gapPx), selected.bottom)
  return {
    left: Math.max(gapPx, Math.min(centered, rightmost)),
    top: onScreen - visible.top + messages.scrollTop,
  }
}

export function SelectionToolbar({ canQuote }: { canQuote: boolean }) {
  const toolbar = useRef<HTMLDivElement>(null)
  const [state, setState] = useState(closedToolbar)
  useEffect(() => {
    const element = toolbar.current!
    const messages = element.parentElement!
    let dragging = false
    const close = () => setState((current) => ({ ...current, open: false }))
    const refresh = () => {
      if (dragging) return
      const range = selectedRange(messages)
      const plain = range && selectionText(messages, range, 'plain')
      if (!plain) return close()
      setState({
        open: true,
        ...positionAbove(range, element, messages),
        markdown: selectionText(messages, range, 'markdown'),
        plain,
      })
    }
    const startDragging = (event: PointerEvent) => {
      if (event.button || element.contains(event.target as Node)) return
      dragging = true
      close()
    }
    const stopDragging = () => {
      if (!dragging) return
      dragging = false
      refresh()
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    const resized = new ResizeObserver(() => {
      setState(closedToolbar)
      refresh()
    })
    resized.observe(messages)
    document.addEventListener('selectionchange', refresh)
    document.addEventListener('pointerdown', startDragging)
    document.addEventListener('pointerup', stopDragging)
    document.addEventListener('pointercancel', stopDragging)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      resized.disconnect()
      document.removeEventListener('selectionchange', refresh)
      document.removeEventListener('pointerdown', startDragging)
      document.removeEventListener('pointerup', stopDragging)
      document.removeEventListener('pointercancel', stopDragging)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [])
  return (
    <div
      ref={toolbar}
      class="selection-toolbar"
      data-open={String(state.open)}
      style={{ left: `${state.left}px`, top: `${state.top}px` }}
      onMouseDown={(event) => event.preventDefault()}
    >
      {canQuote && (
        <button
          type="button"
          onClick={() => {
            getSelection()?.removeAllRanges()
            requestQuote(state.plain)
          }}
        >
          <StrokeIcon path="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 6 6v4" size={16} strokeWidth={2} />
          引用
        </button>
      )}
      <CopyButton text={state.markdown} label="コピー" />
    </div>
  )
}
