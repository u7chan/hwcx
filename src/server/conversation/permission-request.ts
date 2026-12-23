import type { PermissionRequest } from '../../shared/permission-request'
import { contextDir } from '../providers/claude'

const statusDelayToleranceMs = 3_000
const deletionCommand = /(^|[\s;&|({`'"/\\])rm(dir)?($|[\s;&|)}`'"])/
const lineBreakWithoutContinuation = /(?<!\\)\n/

export function parsePermissionRequest(
  record: unknown,
  blockedSinceMs: number,
): PermissionRequest | undefined {
  if (!record || typeof record !== 'object') return
  const { at, tool, target, description } = record as Record<string, unknown>
  if (typeof at !== 'number' || at < blockedSinceMs - statusDelayToleranceMs) return
  if (typeof tool !== 'string' || typeof target !== 'string') return
  return {
    tool,
    target,
    ...(tool === 'Bash' && typeof description === 'string' && description ? { description } : {}),
    deletions:
      tool === 'Bash'
        ? target.split(lineBreakWithoutContinuation).filter((line) => deletionCommand.test(line))
        : [],
  }
}

export async function readPermissionRequest(sessionId: string, blockedSinceMs: number) {
  const record = await Bun.file(`${contextDir}/${sessionId}.permission.json`)
    .json()
    .catch(() => null)
  return parsePermissionRequest(record, blockedSinceMs)
}
