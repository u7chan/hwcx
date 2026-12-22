import { signal } from 'hono/jsx/signal'

export const currentHash = signal(location.hash)
export const confirmingLeave = signal(false)

let hasUnsavedChanges = () => false

export function confirmLeaveWhen(check: () => boolean) {
  hasUnsavedChanges = check
}

window.addEventListener('hashchange', () => {
  if (currentHash.value === location.hash) confirmingLeave.value = false
  else navigate(location.hash, 'GUI')
})

export const conversationMode = signal<'GUI' | 'TUI'>('GUI')

export function setConversationMode(mode: 'GUI' | 'TUI') {
  conversationMode.value = mode
}

export function navigate(hash: string, mode: 'GUI' | 'TUI') {
  location.hash = hash
  if (location.hash !== currentHash.value && hasUnsavedChanges()) {
    confirmingLeave.value = true
    return
  }
  currentHash.value = location.hash
  conversationMode.value = mode
}

export function openPage(hash: string) {
  history.pushState({ openedInApp: true }, '', hash)
  currentHash.value = hash
}

export function backToOpener(parentHash: string) {
  if (history.state?.openedInApp) history.back()
  else navigate(parentHash, 'GUI')
}

export function finishLeaving() {
  confirmingLeave.value = false
  currentHash.value = location.hash
}

export function cancelLeaving(movedBack: boolean) {
  confirmingLeave.value = false
  if (movedBack) history.pushState({ openedInApp: true }, '', currentHash.value)
  else history.back()
}
