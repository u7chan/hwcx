export function shortTokens(tokens: number) {
  if (tokens >= 1000000) return Math.round(tokens / 100000) / 10 + 'M'
  return tokens < 1000 ? String(tokens) : Math.round(tokens / 1000) + 'k'
}
