import './page-transition.css'

let latestTransition: ViewTransition | undefined
let scrollTopBeforeSettings = 0

function settingsDepth(hash: string) {
  return hash.startsWith('#settings') ? hash.split('/').length : 0
}

function signalsRendered() {
  return Promise.resolve()
}

export function movePage(from: string, to: string, still: boolean, show: () => void) {
  const fromDepth = settingsDepth(from)
  const toDepth = settingsDepth(to)
  if (fromDepth === toDepth) return show()
  if (!fromDepth) scrollTopBeforeSettings = scrollY
  const render = async () => {
    show()
    await signalsRendered()
    if (!toDepth) scrollTo(0, scrollTopBeforeSettings)
  }
  if (
    still ||
    !document.startViewTransition ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  )
    return void render()
  const { dataset } = document.documentElement
  dataset.pageMove = toDepth > fromDepth ? 'forward' : 'back'
  const transition = document.startViewTransition(render)
  latestTransition = transition
  transition.ready.catch(() => {})
  void transition.finished.finally(() => {
    if (latestTransition === transition) delete dataset.pageMove
  })
}
