import { signal } from 'hono/jsx/signal'
import { api } from '../api'
import { selectedAgentId } from './projects-store'

export const pagePreview = signal<{ path: string; url?: string; error?: string } | null>(null)

export async function openPagePreview(path: string) {
  const opening = { path }
  pagePreview.value = opening
  let result: { url: string } | { error: string }
  try {
    const response = await api.conversation.previews.$post({
      query: { agentId: selectedAgentId.peek()! },
      json: { path },
    })
    result =
      Number(response.status) === 401 ? { error: '再ログインしてください' } : await response.json()
  } catch {
    result = { error: 'プレビューを開けません。もう一度お試しください' }
  }
  if (pagePreview.value === opening) pagePreview.value = { path, ...result }
}

export function closePagePreview() {
  pagePreview.value = null
}
