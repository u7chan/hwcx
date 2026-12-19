import { signal } from 'hono/jsx/signal'

export const currentHash = signal(location.hash)

window.addEventListener('hashchange', () => {
  if (currentHash.value === location.hash) return
  navigate(location.hash, 'GUI')
})

export function agentHash(projectId: string, agentId: string) {
  return `#chat/${encodeURIComponent(projectId)}/${encodeURIComponent(agentId)}`
}

export const conversationMode = signal<'GUI' | 'TUI'>('GUI')

export function setConversationMode(mode: 'GUI' | 'TUI') {
  conversationMode.value = mode
}

export function navigate(hash: string, mode: 'GUI' | 'TUI') {
  location.hash = hash
  currentHash.value = location.hash
  conversationMode.value = mode
}
