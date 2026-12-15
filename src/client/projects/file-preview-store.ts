import { signal } from 'hono/jsx/signal'
import type { LinkedFile } from '../../server/conversation/linked-files'
import { api } from '../api'
import { decodeText } from './decode-text'
import { selectedAgentId } from './projects-store'

export const filePreview = signal<
  | (LinkedFile & {
      url?: string
      text?: string
      size?: number
      encoding?: string
      error?: string
    })
  | null
>(null)

export const csvView = signal<'table' | 'raw'>('table')

function fileQuery(path: string) {
  return { agentId: selectedAgentId.peek()!, path }
}

export function fileUrl(path: string) {
  return '/api' + api.conversation['workspace-files'].$path({ query: fileQuery(path) })
}

async function loadPage(path: string) {
  const { agentId } = fileQuery(path)
  const response = await api.conversation.previews.$post({ query: { agentId }, json: { path } })
  return Number(response.status) === 401 ? null : await response.json()
}

async function loadText(path: string) {
  const response = await api.conversation['workspace-files'].$get({ query: fileQuery(path) })
  if (Number(response.status) === 401) return null
  if (!response.ok) return { error: 'ファイルが見つかりません' }
  const bytes = await response.arrayBuffer()
  return { ...decodeText(bytes), size: bytes.byteLength }
}

export async function openFilePreview({ path, view }: LinkedFile) {
  const opening = { path, view }
  filePreview.value = opening
  let result: { url: string } | { text: string; encoding: string; size: number } | { error: string }
  try {
    const load = view === 'page' ? loadPage : loadText
    result = (await load(path)) ?? { error: '再ログインしてください' }
  } catch {
    result = { error: 'ファイルを開けません。もう一度お試しください' }
  }
  if (filePreview.value === opening) filePreview.value = { ...opening, ...result }
}

export function closeFilePreview() {
  filePreview.value = null
}
