export function Resizer({
  onResize,
  onResizeEnd,
}: {
  onResize: (left: number, handle: HTMLElement) => void
  onResizeEnd?: (handle: HTMLElement) => void
}) {
  return (
    <div
      class="resizer"
      role="separator"
      aria-orientation="vertical"
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        const handle = event.currentTarget as HTMLDivElement
        handle.setPointerCapture(event.pointerId)
        let moved = false
        handle.onlostpointercapture = () => {
          handle.onpointermove = null
          if (moved) onResizeEnd?.(handle)
        }
        const offset = event.clientX - handle.getBoundingClientRect().left
        handle.onpointermove = (move) => {
          moved = true
          onResize(move.clientX - offset, handle)
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const handle = event.currentTarget as HTMLDivElement
        const step = event.key === 'ArrowLeft' ? -16 : 16
        onResize(handle.getBoundingClientRect().left + step, handle)
        onResizeEnd?.(handle)
      }}
    />
  )
}
