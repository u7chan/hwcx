import { signal } from 'hono/jsx/signal'

export const requestedQuote = signal<string | null>(null)

export function requestQuote(text: string | null) {
  requestedQuote.value = text
}

export function appendQuote(draft: string, text: string) {
  const quote = text
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n')
  return [draft.trimEnd(), quote, ''].filter((part, i) => i || part).join('\n\n')
}
