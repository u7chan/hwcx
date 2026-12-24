export type ContextUsage = {
  tokens: number | null
  window: number
  compactAt?: number
  compactPercent?: number
}

export function contextUsage(
  tokens: number | null,
  window: number,
  compactAt?: number,
): ContextUsage | null {
  if (!Number.isSafeInteger(window) || window <= 0) return null
  if (tokens === null) return { tokens, window }
  if (!Number.isSafeInteger(tokens) || tokens < 0) return null
  return Number.isSafeInteger(compactAt) && compactAt! > 0 && compactAt! <= window
    ? { tokens, window, compactAt }
    : { tokens, window }
}
