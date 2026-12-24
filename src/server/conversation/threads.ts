import { splitListBlock } from './attachments'
import { unwrapPastedContent } from './pasted-content'

export const maxThreads = 20

export type ThreadSummary = {
  id: string
  title: string
  updatedAt: number
  turns: number
  contextTokens: number | null
  lastReply: string | null
  pullRequest?: number
  otherWorktree?: string
}

export function replyExcerpt(text = '') {
  const plain = text
    .replace(/^\s*```.*$/gm, '')
    .replace(/^\s*(?:#{1,6}|[-*>]|\d+\.)\s+/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.slice(0, 240) || null
}

export function threadTitle(text: string) {
  const content = unwrapPastedContent(text)
  const { text: withoutAttached } = splitListBlock('attached_files', content)
  const title = splitListBlock('referenced_files', withoutAttached).text.trim()
  return (title || '添付ファイル').slice(0, 160)
}
