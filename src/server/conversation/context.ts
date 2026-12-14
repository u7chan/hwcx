export type ContextUsage = { tokens: number; window: number; compactPercent?: number }

export function contextUsage(tokens: number, window: number): ContextUsage | null {
  return Number.isSafeInteger(tokens) && tokens >= 0 && Number.isSafeInteger(window) && window > 0
    ? { tokens, window }
    : null
}
