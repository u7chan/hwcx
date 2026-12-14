export type ContextUsage = { tokens: number; window: number; compactPercent?: number }

export function contextUsage(tokens: number, window: number): ContextUsage | null {
  return Number.isSafeInteger(tokens) && tokens >= 0 && Number.isSafeInteger(window) && window > 0
    ? { tokens, window }
    : null
}

export function codexContext(content: string) {
  for (const line of content.split('\n').reverse()) {
    if (!line.includes('"token_count"') && !line.includes('"compacted"')) continue
    let row
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (row.type === 'compacted') return null
    if (row.type !== 'event_msg' || row.payload?.type !== 'token_count') continue
    const info = row.payload.info
    if (info) return contextUsage(info.last_token_usage?.total_tokens, info.model_context_window)
  }
  return undefined
}

export async function readCodexContext(path?: string | null) {
  if (!path) return null
  try {
    const file = Bun.file(path)
    // Avoid loading the entire rollout on each history refresh.
    let suffix = ''
    for (let end = file.size; end > 0;) {
      const start = Math.max(0, end - 65536)
      const chunk = (await file.slice(start, end).text()) + suffix
      const boundary = start === 0 ? 0 : chunk.indexOf('\n') + 1
      if (boundary || !start) {
        const usage = codexContext(chunk.slice(boundary))
        if (usage !== undefined) return usage
      }
      suffix = boundary ? chunk.slice(0, boundary) : chunk
      end = start
    }
    return null
  } catch {
    return null
  }
}
