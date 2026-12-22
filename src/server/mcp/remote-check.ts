import type { McpTool, RemoteMcpCheck, RemoteMcpFailure } from '../../shared/mcp'

const checkTimeoutMs = 5000
const maxToolPages = 20

type RpcMessage = { id?: unknown; result?: Record<string, unknown> }

function eventData(event: string) {
  return event
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trimStart())
    .join('\n')
}

async function readEventStreamReply(body: ReadableStream<Uint8Array>, id: number) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      const events = buffer.split(/\r?\n\r?\n/)
      buffer = events.pop()!
      for (const event of events) {
        const data = eventData(event)
        if (!data) continue
        const message = JSON.parse(data) as RpcMessage | null
        if (message?.id === id) return message
      }
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

async function readReply(response: Response, id: number) {
  if (response.body && response.headers.get('content-type')?.includes('text/event-stream'))
    return readEventStreamReply(response.body, id)
  const message = (await response.json()) as RpcMessage | null
  if (message?.id === id) return message
}

function readTools(tools: unknown): McpTool[] {
  if (!Array.isArray(tools)) throw new Error('Invalid tools')
  return tools.flatMap((tool) => {
    if (typeof tool?.name !== 'string' || !tool.name) return []
    return typeof tool.description === 'string' && tool.description
      ? { name: tool.name, description: tool.description }
      : { name: tool.name }
  })
}

export async function checkRemoteMcp(
  url: string,
  timeoutMs = checkTimeoutMs,
): Promise<RemoteMcpCheck> {
  const startedAt = performance.now()
  const signal = AbortSignal.timeout(timeoutMs)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  }
  let failure: RemoteMcpFailure = 'unreachable'
  let httpStatus: number | undefined
  let lastId = 0

  function post(message: object) {
    return fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      signal,
    })
  }

  async function request(method: string, params: object) {
    const id = ++lastId
    const response = await post({ id, method, params })
    if (failure === 'unreachable') failure = 'not-mcp'
    if (!response.ok) {
      httpStatus = response.status
      throw new Error('HTTP error')
    }
    const result = (await readReply(response, id))?.result
    if (!result) throw new Error('No result')
    return { result, sessionId: response.headers.get('mcp-session-id') }
  }

  async function listTools() {
    const tools: McpTool[] = []
    let cursor: unknown
    for (let page = 0; page < maxToolPages; page++) {
      const { result } = await request('tools/list', cursor ? { cursor } : {})
      tools.push(...readTools(result.tools))
      cursor = result.nextCursor
      if (!cursor) break
    }
    return tools
  }

  try {
    const { result, sessionId } = await request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'hwcx', version: '1.0.0' },
    })
    if (typeof result.protocolVersion !== 'string') throw new Error('Invalid initialize result')
    failure = 'tools-failed'
    headers['MCP-Protocol-Version'] = result.protocolVersion
    if (sessionId) headers['Mcp-Session-Id'] = sessionId
    await post({ method: 'notifications/initialized' })
    const { tools: offersTools } = (result.capabilities ?? {}) as { tools?: unknown }
    const tools = offersTools ? await listTools() : []
    return { ok: true, elapsedMs: Math.round(performance.now() - startedAt), tools }
  } catch {
    return {
      ok: false,
      reason: signal.aborted ? 'timeout' : failure,
      ...(httpStatus ? { httpStatus } : {}),
    }
  } finally {
    if (headers['Mcp-Session-Id'])
      fetch(url, { method: 'DELETE', headers, signal: AbortSignal.timeout(timeoutMs) }).catch(
        () => {},
      )
  }
}
