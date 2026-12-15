import { signal } from 'hono/jsx/signal'
import type { LinkedFile } from '../../server/conversation/linked-files'
import { maxTextPreviewBytes } from '../../shared/previews'
import { api } from '../api'
import { readStorage, writeStorage } from '../storage'
import { decodeText } from './decode-text'
import { selectedAgentId } from './projects-store'

export type FilePreviewState = LinkedFile & {
  url?: string
  text?: string
  size?: number
  encoding?: string
  error?: string
}

export const filePreview = signal<FilePreviewState | null>(null)

export const filePreviewShown = signal(false)

export const rawPreview = signal(false)

export function setRawPreview(raw: boolean) {
  rawPreview.value = raw
}

export const indentGuides = signal(readStorage('indent-guides') !== 'off')

export function setIndentGuides(shown: boolean) {
  indentGuides.value = shown
  writeStorage('indent-guides', shown ? '' : 'off')
}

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
  if (bytes.byteLength > maxTextPreviewBytes)
    return { size: bytes.byteLength, error: '1MBを超えるため Raw では表示できません' }
  return { ...decodeText(bytes), size: bytes.byteLength }
}

async function loadPageWithSource(path: string) {
  const [source, page] = await Promise.all([loadText(path), loadPage(path)])
  return page && { ...source, ...page }
}

export function openFilePreview(file: LinkedFile) {
  setRawPreview(false)
  filePreviewShown.value = true
  return loadFilePreview(file)
}

export async function loadFilePreview({ path, view }: LinkedFile) {
  const opening = { path, view }
  filePreview.value = opening
  let result: Omit<FilePreviewState, keyof LinkedFile>
  try {
    const load = view === 'page' ? loadPageWithSource : loadText
    result = (await load(path)) ?? { error: '再ログインしてください' }
  } catch {
    result = { error: 'ファイルを開けません。もう一度お試しください' }
  }
  if (filePreview.value === opening) filePreview.value = { ...opening, ...result }
}

export async function closeFilePreview(slideOut?: Promise<unknown>) {
  filePreviewShown.value = false
  await slideOut
  if (!filePreviewShown.value) filePreview.value = null
}

export function closeFilePreviewOnAgentChange() {
  void selectedAgentId.value
  void closeFilePreview()
}
