import { splitListBlock } from './attachments'
import { unwrapPastedContent } from './pasted-content'

export const maxThreads = 20

export type ThreadSummary = {
  id: string
  title: string
  updatedAt: number
  turns: number
  contextTokens: number | null
}

export function threadTitle(text: string) {
  const content = unwrapPastedContent(text)
  const { text: withoutAttached } = splitListBlock('attached_files', content)
  const title = splitListBlock('referenced_files', withoutAttached).text.trim()
  return (title || '添付ファイル').slice(0, 160)
}
