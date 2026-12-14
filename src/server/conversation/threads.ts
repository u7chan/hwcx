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
  return unwrapPastedContent(text).slice(0, 160)
}
