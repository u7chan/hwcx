import { itemTops, slideItems } from './slide-items'

type Reorder = (ids: string[]) => Promise<void>

function hasSiblings(handle: HTMLElement) {
  return handle.closest('[data-drag-id]')!.parentElement!.children.length > 1
}

export function pressHeading(event: PointerEvent, reorder: Reorder) {
  if (event.button !== 0 || (event.target as Element).closest('button, dialog')) return
  const handle = event.currentTarget as HTMLElement
  if (!hasSiblings(handle)) return
  if (event.pointerType !== 'touch') {
    event.preventDefault()
    dragItem(handle, event.pointerId, event.clientY, reorder)
    return
  }
  let pointerY = event.clientY
  const longPress = setTimeout(() => {
    navigator.vibrate?.(10)
    dragItem(handle, event.pointerId, pointerY, reorder)
  }, 300)
  handle.onpointermove = (move) => {
    pointerY = move.clientY
  }
  handle.onpointerup = handle.onpointercancel = () => clearTimeout(longPress)
}

const rowDragThreshold = 4

export function pressRow(event: PointerEvent, reorder: Reorder) {
  if (event.pointerType !== 'mouse' || event.button !== 0) return
  if ((event.target as Element).closest('button, dialog')) return
  event.preventDefault()
  const handle = event.currentTarget as HTMLElement
  if (!hasSiblings(handle)) return
  const startY = event.clientY
  handle.onpointermove = (move) => {
    if (Math.abs(move.clientY - startY) < rowDragThreshold) return
    swallowClickAfterDrag(handle)
    dragItem(handle, event.pointerId, startY, reorder)
  }
  handle.onpointerup = () => {
    handle.onpointermove = null
  }
}

function swallowClickAfterDrag(handle: HTMLElement) {
  const swallow = (click: Event) => {
    click.preventDefault()
    click.stopPropagation()
  }
  addEventListener('click', swallow, { capture: true })
  handle.addEventListener(
    'lostpointercapture',
    () => setTimeout(() => removeEventListener('click', swallow, { capture: true })),
    { once: true },
  )
}

function dragItem(handle: HTMLElement, pointerId: number, startY: number, reorder: Reorder) {
  const dragged = handle.closest<HTMLElement>('[data-drag-id]')!
  const list = dragged.parentElement!
  const scroller = list.closest('.project-scroll')!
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
    const visibleTop = Math.max(scroller.getBoundingClientRect().top, 0)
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
