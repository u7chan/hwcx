import { computed, signal } from 'hono/jsx/signal'
import { chatHashOf, isThreadListHash, threadListHashOf } from './page-hash'
import { movePage } from './page-transition'

export const currentHash = signal(location.hash)
export const chatHash = computed(() => chatHashOf(currentHash.value))
export const threadListOpen = computed(() => isThreadListHash(currentHash.value))
export const conversationMode = signal<'GUI' | 'TUI'>('GUI')
export const confirmingLeave = signal(false)

let destinationHash = location.hash
let hasUnsavedChanges = () => false
let backRequestedInApp = false
let browserAnimatesMove = false
let onTopShown: (() => void) | undefined

export function confirmLeaveWhen(check: () => boolean) {
  hasUnsavedChanges = check
}

window.addEventListener('popstate', (event) => {
  browserAnimatesMove = !backRequestedInApp && (event.hasUAVisualTransition ?? true)
  backRequestedInApp = false
})

window.addEventListener('hashchange', () => {
  if (destinationHash === location.hash) {
    confirmingLeave.value = false
    onTopShown = undefined
  } else navigate(location.hash, 'GUI', browserAnimatesMove)
})

function show(hash: string, still = false, mode = conversationMode.value) {
  const from = destinationHash
  destinationHash = hash
  movePage(from, hash, still, () => {
    currentHash.value = hash
    conversationMode.value = mode
  })
  if (!hash) onTopShown?.()
  onTopShown = undefined
}

export function setConversationMode(mode: 'GUI' | 'TUI') {
  conversationMode.value = mode
}

export function navigate(hash: string, mode: 'GUI' | 'TUI', still = false) {
  location.hash = hash
  if (location.hash !== destinationHash && hasUnsavedChanges()) {
    confirmingLeave.value = true
    return
  }
  show(location.hash, still, mode)
}

export function navigateToTop(onShown: () => void) {
  onTopShown = onShown
  navigate('', 'GUI')
}

export function openPage(hash: string) {
  history.pushState({ openedInApp: true }, '', hash)
  show(hash)
}

export function backToOpener(parentHash: string) {
  if (history.state?.openedInApp) {
    backRequestedInApp = true
    history.back()
  } else navigate(parentHash, 'GUI')
}

export function openThreadList() {
  openPage(threadListHashOf(chatHash.value))
}

export function leaveThreadList() {
  backToOpener(chatHash.value)
}

export function finishLeaving() {
  confirmingLeave.value = false
  show(location.hash)
}

export function cancelLeaving(movedBack: boolean) {
  confirmingLeave.value = false
  if (movedBack) history.pushState({ openedInApp: true }, '', destinationHash)
  else history.back()
}
