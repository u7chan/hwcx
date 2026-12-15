export function itemTops(list: Element) {
  const listTop = list.getBoundingClientRect().top
  return new Map(
    Array.from(list.children as HTMLCollectionOf<HTMLElement>, (item) => [
      item.dataset.dragId,
      item.getBoundingClientRect().top - listTop,
    ]),
  )
}

export function slideItems(
  list: Element,
  previousTops: Map<string | undefined, number>,
  moved?: string,
) {
  const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280
  const tops = itemTops(list)
  for (const item of list.children as HTMLCollectionOf<HTMLElement>) {
    const id = item.dataset.dragId
    const shift = (previousTops.get(id) ?? 0) - tops.get(id)!
    const slide = item.animate(
      [{ transform: `translateY(${shift}px)` }, { transform: 'translateY(0)' }],
      { duration, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' },
    )
    if (id === moved) void slide.finished.then(() => item.classList.remove('dragging'))
  }
}

export function slideAgent(row: HTMLElement, move: () => void) {
  const group = row.closest<HTMLElement>('.agent-group')
  const slides = (group ? [row, group] : [row]).map((item) => {
    const list = item.parentElement!
    return { item, list, id: item.dataset.dragId, tops: itemTops(list) }
  })
  move()
  requestAnimationFrame(() => {
    for (const { item, list, id, tops } of slides) {
      if (itemTops(list).get(id) !== tops.get(id)) item.classList.add('dragging')
      slideItems(list, tops, id)
    }
  })
}
