import type { McpTool, RemoteMcpCheck, RemoteMcpFailure } from '../../shared/mcp'
import { RemoteHttpError, RemoteMcpClient, type RemoteTool } from './remote-client'

const checkTimeoutMs = 5000

function describeTool({ name, description }: RemoteTool): McpTool {
  return typeof description === 'string' && description ? { name, description } : { name }
}

function failureOf({ answered, initialized }: RemoteMcpClient): RemoteMcpFailure {
  if (!answered) return 'unreachable'
  return initialized ? 'tools-failed' : 'not-mcp'
}

export async function checkRemoteMcp(
  url: string,
  timeoutMs = checkTimeoutMs,
): Promise<RemoteMcpCheck> {
  const startedAt = performance.now()
  const signal = AbortSignal.timeout(timeoutMs)
  const client = new RemoteMcpClient(url)
  try {
    await client.initialize(signal)
    const tools = (await client.listTools(signal)).map(describeTool)
    return { ok: true, elapsedMs: Math.round(performance.now() - startedAt), tools }
  } catch (error) {
    return {
      ok: false,
      reason: signal.aborted ? 'timeout' : failureOf(client),
      ...(error instanceof RemoteHttpError ? { httpStatus: error.status } : {}),
    }
  } finally {
    client.close(timeoutMs)
  }
}
