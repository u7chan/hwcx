export function followVisibleArea() {
  const viewport = window.visualViewport
  if (!viewport) return
  const { style } = document.documentElement
  const update = () => {
    const zoomed = viewport.scale !== 1
    style.setProperty('--visible-top', zoomed ? '' : `${viewport.offsetTop}px`)
    style.setProperty('--visible-height', zoomed ? '' : `${viewport.height}px`)
  }
  update()
  viewport.addEventListener('resize', update)
  viewport.addEventListener('scroll', update)
}
