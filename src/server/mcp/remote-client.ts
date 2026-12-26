type RpcMessage = {
  id?: unknown
  result?: Record<string, unknown>
  error?: { message?: unknown }
}

export type RemoteTool = { name: string } & Record<string, unknown>

const maxToolPages = 20
const protocolVersion = '2025-11-25'
const supportedVersions = [protocolVersion, '2025-06-18', '2025-03-26']

export function negotiatedVersion(requested: unknown) {
  return supportedVersions.find((version) => version === requested) ?? '2025-06-18'
}

export class RemoteHttpError extends Error {
  constructor(readonly status: number) {
    super('HTTP ' + status)
  }
}

export class RemoteRpcError extends Error {}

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
  const separator = /\r?\n\r?\n/
  let chunks: string[] = []
  let tail = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return
      const text = decoder.decode(value, { stream: true })
      const received = tail + text
      tail = received.slice(-3)
      chunks.push(text)
      if (!separator.test(received)) continue
      const events = chunks.join('').split(separator)
      chunks = [events.pop()!]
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

export class RemoteMcpClient {
  answered = false
  initialized = false
  serverName?: unknown
  private lastId = 0
  private offersTools = false
  private readonly headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  }

  constructor(private readonly url: string) {}

  private post(message: object, signal: AbortSignal) {
    return fetch(this.url, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      signal,
      timeout: false,
    })
  }

  private async request(method: string, params: object, signal: AbortSignal) {
    const id = ++this.lastId
    const response = await this.post({ id, method, params }, signal)
    this.answered = true
    if (!response.ok) throw new RemoteHttpError(response.status)
    const reply = await readReply(response, id)
    if (reply?.error) {
      const { message } = reply.error
      throw new RemoteRpcError(typeof message === 'string' ? message : 'Unknown error')
    }
    if (!reply?.result) throw new Error('No result')
    return { result: reply.result, sessionId: response.headers.get('mcp-session-id') }
  }

  async initialize(signal: AbortSignal) {
    const { result, sessionId } = await this.request(
      'initialize',
      { protocolVersion, capabilities: {}, clientInfo: { name: 'hwcx', version: '1.0.0' } },
      signal,
    )
    if (typeof result.protocolVersion !== 'string') throw new Error('Invalid initialize result')
    this.initialized = true
    this.serverName = (result.serverInfo as { name?: unknown } | undefined)?.name
    this.offersTools = !!(result.capabilities as { tools?: unknown } | undefined)?.tools
    this.headers['MCP-Protocol-Version'] = result.protocolVersion
    if (sessionId) this.headers['Mcp-Session-Id'] = sessionId
    await this.post({ method: 'notifications/initialized' }, signal)
  }

  async listTools(signal: AbortSignal) {
    const tools: RemoteTool[] = []
    if (!this.offersTools) return tools
    let cursor: unknown
    for (let page = 0; page < maxToolPages; page++) {
      const { result } = await this.request('tools/list', cursor ? { cursor } : {}, signal)
      if (!Array.isArray(result.tools)) throw new Error('Invalid tools')
      tools.push(...result.tools.filter((tool) => typeof tool?.name === 'string' && tool.name))
      cursor = result.nextCursor
      if (!cursor) break
    }
    return tools
  }

  async callTool(name: string, input: Record<string, unknown>, signal: AbortSignal) {
    return (await this.request('tools/call', { name, arguments: input }, signal)).result
  }

  close(timeoutMs: number) {
    if (!this.headers['Mcp-Session-Id']) return
    const signal = AbortSignal.timeout(timeoutMs)
    fetch(this.url, { method: 'DELETE', headers: this.headers, signal }).catch(() => {})
  }
}
