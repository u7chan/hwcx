import { type Child, useLayoutEffect, useRef, useState } from 'hono/jsx'

const maxMovingRows = 100

function visibleHeight(content: HTMLElement) {
  const list = content.closest('.file-rows')!
  const belowHeading = list.getBoundingClientRect().bottom - content.getBoundingClientRect().top
  return Math.max(0, Math.min(content.scrollHeight, belowHeading))
}

export function FolderContent({ open, children }: { open: boolean; children: Child }) {
  const content = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(open)
  const movement = useRef<Animation | null>(null)
  const [shown, setShown] = useState(open)
  useLayoutEffect(() => {
    const element = content.current
    if (wasOpen.current === open || !element) return
    wasOpen.current = open
    if (open) setShown(true)
    const interrupted = movement.current?.playState === 'running'
    const height = interrupted ? element.offsetHeight : open ? 0 : visibleHeight(element)
    const opacity = interrupted ? getComputedStyle(element).opacity : open ? 0 : 1
    movement.current?.cancel()
    const still =
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      element.querySelectorAll('.tree-row').length > maxMovingRows
    if (still) return setShown(open)
    const moving = element.animate(
      [
        { height: `${height}px`, opacity },
        { height: `${open ? visibleHeight(element) : 0}px`, opacity: open ? 1 : 0 },
      ],
      { duration: open ? 200 : 150, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)', fill: 'forwards' },
    )
    movement.current = moving
    moving.onfinish = () => {
      if (open) moving.cancel()
      else setShown(false)
    }
  }, [open])
  if (!open && !shown) return null
  return (
    <div class="folder-content" ref={content}>
      {children}
    </div>
  )
}
