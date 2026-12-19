const movements = new WeakMap<HTMLDetailsElement, Animation>()

export function toggleDetails(event: MouseEvent) {
  const summary = event.currentTarget
  if (!(summary instanceof HTMLElement) || event.defaultPrevented) return
  const details = summary.parentElement
  if (!(details instanceof HTMLDetailsElement)) return

  const previous = movements.get(details)
  const opening = !details.open || previous?.id === 'closing'
  const from = getComputedStyle(details).height
  previous?.cancel()
  movements.delete(details)
  event.preventDefault()
  details.open = opening
  if (!matchMedia('(prefers-reduced-motion: no-preference)').matches) return

  const to = getComputedStyle(details).height
  if (from === to) return
  details.open = true
  const movement = details.animate(
    [
      { height: from, overflow: 'clip' },
      { height: to, overflow: 'clip' },
    ],
    { id: opening ? 'opening' : 'closing', duration: 250, easing: 'ease', fill: 'forwards' },
  )
  movements.set(details, movement)
  movement.onfinish = () => {
    if (movements.get(details) !== movement) return
    movements.delete(details)
    if (!opening) details.open = false
    movement.cancel()
  }
}
