import { promptCacheTtlMs } from '../../shared/prompt-cache'

const mainThreadSource = 'repl_main_thread'
export const syntheticModel = '<synthetic>'
const cacheResettingCommandOutput = /^<local-command-stdout>Set (?:model|effort level) to /

type TranscriptRow = ReturnType<typeof JSON.parse>
type TrackedCache = { expiresAt: number; model: string; effort: unknown }

export function promptCacheTracker(sessionId: string) {
  const requestSentAt = new Map<string, number>()
  const countedRequests = new Set<string>()
  let cache: TrackedCache | null = null

  function cacheAfterResponse(row: TranscriptRow): TrackedCache | null {
    const sentAt = requestSentAt.get(row.requestRef)
    if (sentAt === undefined || !Number.isFinite(sentAt)) return null
    const { model, usage } = row.message
    const effort = row.perTurnEffort ?? null
    const written = usage.cache_creation_input_tokens ?? 0
    if (written > 0) {
      const writtenFor1h = usage.cache_creation?.ephemeral_1h_input_tokens
      const writtenFor5m = usage.cache_creation?.ephemeral_5m_input_tokens ?? 0
      if (writtenFor1h !== written || writtenFor5m !== 0) return null
      return { expiresAt: sentAt + promptCacheTtlMs, model, effort }
    }
    const tracked = cache
    const readFromTrackedCache =
      tracked !== null &&
      (usage.cache_read_input_tokens ?? 0) > 0 &&
      tracked.model === model &&
      tracked.effort === effort &&
      sentAt < tracked.expiresAt
    return readFromTrackedCache ? { expiresAt: sentAt + promptCacheTtlMs, model, effort } : null
  }

  return {
    read(row: TranscriptRow) {
      if (row.sessionId !== sessionId || row.isSidechain) return
      if (row.type === 'api-request') {
        if (row.querySource === mainThreadSource && typeof row.id === 'string')
          requestSentAt.set(row.id, Date.parse(row.timestamp))
        return
      }
      if (row.type === 'system' && row.subtype === 'compact_boundary') {
        cache = null
        return
      }
      const content = row.message?.content
      if (row.type === 'user' && typeof content === 'string') {
        if (cacheResettingCommandOutput.test(Bun.stripANSI(content))) cache = null
        return
      }
      if (row.type !== 'assistant' || row.isApiErrorMessage) return
      const { model, usage, stop_reason: stopReason } = row.message ?? {}
      if (typeof row.requestRef !== 'string' || countedRequests.has(row.requestRef)) return
      if (!usage || stopReason == null || typeof model !== 'string' || model === syntheticModel)
        return
      countedRequests.add(row.requestRef)
      cache = cacheAfterResponse(row)
    },
    get expiresAt() {
      return cache?.expiresAt ?? null
    },
  }
}
