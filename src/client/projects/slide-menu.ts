const slideDistance = { submenu: 32, parent: -32 }
const heightAnimationId = 'menu-height'

export function slideMenu(
  menu: HTMLElement,
  destination: keyof typeof slideDistance,
  change: () => void,
) {
  const previousHeight = getComputedStyle(menu).height
  change()
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  requestAnimationFrame(() => {
    const running = menu.getAnimations().find(({ id }) => id === heightAnimationId)
    running?.cancel()
    const timing = { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' }
    menu.animate(
      [
        { height: previousHeight, overflow: 'hidden' },
        { height: getComputedStyle(menu).height, overflow: 'hidden' },
      ],
      { ...timing, id: heightAnimationId },
    )
    for (const item of menu.children)
      item.animate(
        [{ offset: 0, opacity: 0, transform: `translateX(${slideDistance[destination]}px)` }],
        timing,
      )
  })
}
