import { itemTops, slideItems } from './slide-items'

type Reorder = (ids: string[]) => Promise<void>

export function preventTouchDefaultWhileDragging(event: TouchEvent) {
  if ((event.currentTarget as Element).closest('.dragging')) event.preventDefault()
}

function hasSiblings(handle: HTMLElement) {
  return handle.closest('[data-drag-id]')!.parentElement!.children.length > 1
}

function isOnInnerControl(event: PointerEvent, handle: HTMLElement) {
  const control = (event.target as Element).closest('button, dialog')
  return !!control && control !== handle
}

export function pressHeading(event: PointerEvent, reorder: Reorder) {
  const handle = event.currentTarget as HTMLElement
  if (event.button !== 0 || isOnInnerControl(event, handle) || !hasSiblings(handle)) return
  if (event.pointerType !== 'touch') {
    event.preventDefault()
    dragItem(handle, event.pointerId, event.clientY, reorder)
    return
  }
  let pointerY = event.clientY
  const longPress = setTimeout(() => {
    navigator.vibrate?.(10)
    if (handle instanceof HTMLButtonElement) swallowClickAfterDrag(handle)
    dragItem(handle, event.pointerId, pointerY, reorder)
  }, 300)
  handle.onpointermove = (move) => {
    pointerY = move.clientY
  }
  handle.onpointerup = handle.onpointercancel = () => clearTimeout(longPress)
}

const rowDragThreshold = 4

export function pressRow(event: PointerEvent, reorder: Reorder) {
  if ((event.pointerType !== 'mouse' && event.pointerType !== 'pen') || event.button !== 0) return
  const handle = event.currentTarget as HTMLElement
  if (isOnInnerControl(event, handle)) return
  event.preventDefault()
  if (!hasSiblings(handle)) return
  const startY = event.clientY
  const press = new AbortController()
  const { signal } = press
  window.addEventListener(
    'pointermove',
    (move) => {
      if (Math.abs(move.clientY - startY) < rowDragThreshold) return
      press.abort()
      swallowClickAfterDrag(handle)
      dragItem(handle, event.pointerId, startY, reorder, move.clientY)
    },
    { signal },
  )
  window.addEventListener('pointerup', () => press.abort(), { signal })
  window.addEventListener('pointercancel', () => press.abort(), { signal })
}

export function pressButtonRow(event: PointerEvent, reorder: Reorder) {
  if (event.pointerType === 'touch') pressHeading(event, reorder)
  else pressRow(event, reorder)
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

function dragItem(
  handle: HTMLElement,
  pointerId: number,
  startY: number,
  reorder: Reorder,
  pointerY = startY,
) {
  const dragged = handle.closest<HTMLElement>('[data-drag-id]')!
  const list = dragged.parentElement!
  const scroller = list.closest('.project-scroll, .page-body')!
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
  let shift = 0
  let target = start
  let frame = 0

  const scrollAtEdge = () => {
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
  }

  const placeItems = () => {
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
  }

  const follow = () => {
    scrollAtEdge()
    placeItems()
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
    placeItems()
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
