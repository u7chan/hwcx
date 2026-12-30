import type { VisibleItem } from './conversation-views'

function offsetInside(scroller: Element, item: Element) {
  return item.getBoundingClientRect().top - scroller.getBoundingClientRect().top
}

export function firstVisibleItem(scroller: Element): VisibleItem | undefined {
  const { top } = scroller.getBoundingClientRect()
  for (const item of scroller.querySelectorAll<HTMLElement>('[data-item-id]'))
    if (item.getBoundingClientRect().bottom > top && item.checkVisibility())
      return { id: item.dataset.itemId!, offset: offsetInside(scroller, item) }
}

export function scrollToItem(scroller: Element, { id, offset }: VisibleItem) {
  const item = scroller.querySelector(`[data-item-id="${CSS.escape(id)}"]`)
  if (!item?.checkVisibility()) return false
  const moved = offsetInside(scroller, item) - offset
  if (Math.abs(moved) >= 1) scroller.scrollTop += moved
  return true
}

export function watchItemMovement(scroller: Element, onMoved: () => void) {
  const observed = new WeakSet<Element>()
  const sizes = new ResizeObserver(onMoved)
  function observeNewItems() {
    for (const item of scroller.children) {
      if (observed.has(item)) continue
      observed.add(item)
      sizes.observe(item)
    }
  }
  const items = new MutationObserver(() => {
    onMoved()
    observeNewItems()
  })
  observeNewItems()
  items.observe(scroller, { childList: true })
  return () => {
    sizes.disconnect()
    items.disconnect()
  }
}
