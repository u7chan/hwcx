import { chatHashOf, isThreadListHash } from './page-hash'
import './page-transition.css'

let latestTransition: ViewTransition | undefined
let scrollTopBeforePages = 0

function isSettings(hash: string) {
  return hash.startsWith('#settings')
}

function pageDepth(hash: string) {
  if (isSettings(hash)) return 1 + hash.split('/').length
  return isThreadListHash(hash) ? 1 : 0
}

function switchesChat(from: string, to: string) {
  return !isSettings(from) && !isSettings(to) && chatHashOf(from) !== chatHashOf(to)
}

function signalsRendered() {
  return Promise.resolve()
}

export function movePage(from: string, to: string, still: boolean, show: () => void) {
  const fromDepth = pageDepth(from)
  const toDepth = pageDepth(to)
  if (fromDepth === toDepth || switchesChat(from, to)) return show()
  if (!fromDepth) scrollTopBeforePages = scrollY
  const render = async () => {
    show()
    await signalsRendered()
    if (!toDepth) scrollTo(0, scrollTopBeforePages)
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
