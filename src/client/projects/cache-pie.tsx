import { promptCacheTtlMs } from '../../shared/prompt-cache'

const minuteMs = 60_000
const cacheSoonMinutes = 5

export function cacheRemaining(expiresAt: number, nowMs: number) {
  const remainingMs = Math.max(0, expiresAt - nowMs)
  const remainingMinutes = Math.ceil(remainingMs / minuteMs)
  return {
    remainingMinutes,
    remainingPercent: Math.min(100, (remainingMs / promptCacheTtlMs) * 100),
    tone: remainingMs === 0 ? 'expired' : remainingMinutes <= cacheSoonMinutes ? 'soon' : 'fresh',
  }
}

export function CachePie({ remainingPercent, size }: { remainingPercent: number; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" />
      <circle
        cx="12"
        cy="12"
        r="4.5"
        stroke="currentColor"
        stroke-width="9"
        pathLength="100"
        stroke-dasharray={remainingPercent + ' 100'}
        transform="rotate(-90 12 12)"
      />
    </svg>
  )
}
