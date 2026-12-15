import { reorderProjects } from './projects-store'
import { itemTops, slideItems } from './slide-items'
import { StrokeIcon } from './stroke-icon'

function pressGrip(event: PointerEvent, reorder: (ids: string[]) => Promise<void>) {
  if (event.button !== 0) return
  event.preventDefault()
  dragItem(event.currentTarget as HTMLElement, event.pointerId, event.clientY, reorder)
}

export function pressProject(event: PointerEvent) {
  if (event.pointerType !== 'touch' || (event.target as Element).closest('.drag-grip')) {
    pressGrip(event, reorderProjects)
    return
  }
  const handle = event.currentTarget as HTMLElement
  let pointerY = event.clientY
  const longPress = setTimeout(() => {
    navigator.vibrate?.(10)
    dragItem(handle, event.pointerId, pointerY, reorderProjects)
  }, 300)
  handle.onpointermove = (move) => {
    pointerY = move.clientY
  }
  handle.onpointerup = handle.onpointercancel = () => clearTimeout(longPress)
}

function dragItem(
  handle: HTMLElement,
  pointerId: number,
  startY: number,
  reorder: (ids: string[]) => Promise<void>,
) {
  const dragged = handle.closest<HTMLElement>('[data-drag-id]')!
  const list = dragged.parentElement!
  const scroller = list.closest('.project-scroll')!
  const fixedHeading = document.querySelector('.projects-heading')!
  const items = [...list.children] as HTMLElement[]
  const others = items.filter((item) => item !== dragged)
  const start = items.indexOf(dragged)
  const grabOffset = startY - dragged.getBoundingClientRect().top
  const bottomOf = (item: HTMLElement) => item.offsetTop + item.offsetHeight
  const vacatedHeight =
    start < others.length
      ? others[start]!.offsetTop - dragged.offsetTop
      : bottomOf(dragged) - bottomOf(others[start - 1]!)
  const centers = others.map((item) => item.offsetTop - items[0]!.offsetTop + item.offsetHeight / 2)
  let pointerY = startY
  let shift = 0
  let target = start
  let frame = 0

  const follow = () => {
    const visibleTop = fixedHeading.getBoundingClientRect().bottom
    const visibleBottom = innerHeight - 64
    const { top: listTop, bottom: listBottom } = list.getBoundingClientRect()
    const edgeScroll =
      pointerY < visibleTop && listTop < visibleTop
        ? -10
        : pointerY > visibleBottom && listBottom > visibleBottom
          ? 10
          : 0
    if (edgeScroll) {
      scrollBy(0, edgeScroll)
      scroller.scrollBy(0, edgeScroll)
    }
    const bounds = list.getBoundingClientRect()
    const top = Math.min(
      Math.max(pointerY - grabOffset, bounds.top),
      bounds.bottom - dragged.offsetHeight,
    )
    shift = top - (dragged.getBoundingClientRect().top - shift)
    dragged.style.transform = `translateY(${shift}px)`
    const draggedTop = top - bounds.top
    const draggedBottom = draggedTop + dragged.offsetHeight
    target = centers.filter((center, i) =>
      i < start ? center <= draggedTop : center < draggedBottom,
    ).length
    others.forEach((item, i) => {
      const makeRoom =
        i < start ? (i >= target ? vacatedHeight : 0) : i < target ? -vacatedHeight : 0
      item.style.transform = `translateY(${makeRoom}px)`
    })
    frame = requestAnimationFrame(follow)
  }

  handle.setPointerCapture(pointerId)
  dragged.classList.add('dragging')
  list.classList.add('reordering')
  frame = requestAnimationFrame(follow)
  handle.onpointermove = (move) => {
    pointerY = move.clientY
  }
  handle.onlostpointercapture = () => {
    cancelAnimationFrame(frame)
    handle.onpointermove = null
    handle.onlostpointercapture = null
    const tops = itemTops(list)
    list.classList.remove('reordering')
    for (const item of items) item.style.transform = ''
    const ids = others.map((item) => item.dataset.dragId!)
    ids.splice(target, 0, dragged.dataset.dragId!)
    if (target !== start) void reorder(ids)
    requestAnimationFrame(() => slideItems(list, tops, dragged.dataset.dragId))
  }
}

export function DragGrip({ reorder }: { reorder?: (ids: string[]) => Promise<void> }) {
  return (
    <span
      class="drag-grip"
      onPointerDown={reorder && ((event: PointerEvent) => pressGrip(event, reorder))}
    >
      <StrokeIcon path="M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01" strokeWidth={3} />
    </span>
  )
}
