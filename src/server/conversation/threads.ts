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
  const attachedFilesStart = content.lastIndexOf('<attached_files>\n')
  const title =
    attachedFilesStart >= 0 && content.endsWith('\n</attached_files>')
      ? content.slice(0, attachedFilesStart).trim()
      : content
  return (title || '添付ファイル').slice(0, 160)
}
