import { chmodSync, rmSync } from 'node:fs'
import type { ToolCallState, ToolOutput } from '../../shared/access-log'
import type { GivenTools } from '../../shared/isolation'
import { hwcxMcpName } from '../../shared/mcp'
import type { Agent } from '../../shared/project'
import {
  RemoteHttpError,
  RemoteMcpClient,
  RemoteRpcError,
  negotiatedVersion,
} from '../mcp/remote-client'
import { readRemoteMcp } from '../mcp/remote-registry'
import { saveGeneratedFile } from './generated-files'
import { toolPath } from './isolated-cli'
import { isolatedCli } from './isolated-clis'
import { isolatedDir } from './paths'
import { recordCall, recordResult } from './tool-log'

export type ToolRelayAgent = Pick<Agent, 'id' | 'name' | 'provider' | 'model' | 'isolation'>

type Content = { type?: unknown } & Record<string, unknown>
type ToolResult = {
  state: ToolCallState
  output: ToolOutput[]
  reason?: string
  reply: { content: Content[]; structuredContent?: unknown; isError?: boolean }
}

const connectTimeoutMs = 10_000
const callTimeoutMs = 10 * 60_000
const keepAliveMs = 15_000
const idleTimeoutSeconds = 60
const maxBodyBytes = 32 * 1024 * 1024
const maxReasonLength = 500
const hiddenSecret = '（認証のため伏せています）'
const mediaLabels = { image: '画像', audio: '音声', file: 'ファイル' }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : undefined)
const textContent = (text: string): Content => ({ type: 'text', text })
const errorReply = (text: string) => ({ content: [textContent(text)], isError: true })

function unregisteredReason(dir: string, { server, url }: GivenTools) {
  const registered = readRemoteMcp(dir).find((item) => item.name === server && item.url === url)
  if (!registered) return 'この MCP は、設定から削除されています'
  if (!registered.enabled) return 'この MCP は、設定で無効になっています'
}

function saveMedia(agentDir: string, name: string, content: Content) {
  const resource = isRecord(content.resource) ? content.resource : {}
  const data = content.type === 'resource' ? textOf(resource.blob) : textOf(content.data)
  if (data === undefined) return
  const mimeType = textOf(content.mimeType) ?? textOf(resource.mimeType)
  const kind = content.type === 'image' || content.type === 'audio' ? content.type : 'file'
  const { path, size } = saveGeneratedFile(agentDir, name, mimeType, data)
  const output: ToolOutput = { kind, ...(mimeType ? { mimeType } : {}), size }
  const saved = `${mediaLabels[kind]}を ${path} に保存しました。コンテンツで使うときは、コンテンツのフォルダーにコピーしてください`
  return { output, content: textContent(saved) }
}

function textSize(content: Content) {
  const resource = isRecord(content.resource) ? content.resource : {}
  return (textOf(content.text) ?? textOf(resource.text) ?? JSON.stringify(content)).length
}

function receiveResult(
  agentDir: string,
  callId: string,
  { content, structuredContent, isError }: Record<string, unknown>,
): ToolResult {
  const received = (Array.isArray(content) ? content.filter(isRecord) : []).map((item, index) => {
    const media = saveMedia(agentDir, index ? `${callId}-${index + 1}` : callId, item)
    return media ?? { output: { kind: 'text' as const, size: textSize(item) }, content: item }
  })
  const reply = {
    content: received.map((item): Content => item.content),
    ...(structuredContent === undefined ? {} : { structuredContent }),
  }
  if (isError === true) {
    const reason = reply.content.map(({ text }) => textOf(text)).find(Boolean)
    return {
      state: 'failed',
      output: [],
      reason: reason ?? '理由は返されませんでした',
      reply: { ...reply, isError },
    }
  }
  const output: ToolOutput[] = received.map((item) => item.output)
  if (!output.length && structuredContent !== undefined)
    output.push({ kind: 'text', size: JSON.stringify(structuredContent).length })
  return { state: 'done', output, reply }
}

function stopped(state: 'failed' | 'unknown', reason: string): ToolResult {
  return { state, output: [], reason, reply: errorReply(reason) }
}

function lostReply(error: unknown): ToolResult {
  if (error instanceof RemoteRpcError) return stopped('failed', error.message)
  if (error instanceof RemoteHttpError && error.status < 500)
    return stopped('failed', `MCP サーバーが HTTP ${error.status} を返しました`)
  return stopped(
    'unknown',
    'MCP サーバーから結果を受け取れませんでした。実行された可能性があります',
  )
}

async function runTool(
  agentDir: string,
  callId: string,
  url: string,
  tool: string,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const client = new RemoteMcpClient(url)
  try {
    try {
      await client.initialize(AbortSignal.timeout(connectTimeoutMs))
    } catch {
      return stopped('failed', 'MCP サーバーに接続できませんでした')
    }
    if (client.serverName === hwcxMcpName) return stopped('failed', 'HWCX の MCP は使えません')
    let result
    try {
      result = await client.callTool(tool, input, AbortSignal.timeout(callTimeoutMs))
    } catch (error) {
      return lostReply(error)
    }
    try {
      return receiveResult(agentDir, callId, result)
    } catch (error) {
      console.error('generated file', error)
      return stopped('failed', 'ツールは実行されましたが、受け取ったファイルを保存できませんでした')
    }
  } finally {
    client.close(connectTimeoutMs)
  }
}

async function usableTools(dir: string, given: GivenTools) {
  if (unregisteredReason(dir, given)) return []
  const client = new RemoteMcpClient(given.url)
  const signal = AbortSignal.timeout(connectTimeoutMs)
  try {
    await client.initialize(signal)
    if (client.serverName === hwcxMcpName) throw new Error('Refusing to relay hwcx')
    return (await client.listTools(signal)).filter(({ name }) => given.tools.includes(name))
  } finally {
    client.close(connectTimeoutMs)
  }
}

function streamMessage(message: Promise<object>) {
  let waiting: Timer | undefined
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(': accepted\n\n'))
      waiting = setInterval(() => controller.enqueue(encoder.encode(': waiting\n\n')), keepAliveMs)
      const data = JSON.stringify(await message)
      if (!waiting) return
      clearInterval(waiting)
      controller.enqueue(encoder.encode(`event: message\ndata: ${data}\n\n`))
      controller.close()
    },
    cancel() {
      clearInterval(waiting)
      waiting = undefined
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

export function openToolRelay(path: string, dir: string, agent: ToolRelayAgent) {
  const servers = agent.isolation?.tools ?? []
  const { secretPattern } = isolatedCli(agent.provider)
  const hideSecrets = (text: string) =>
    secretPattern ? text.replaceAll(new RegExp(secretPattern, 'g'), hiddenSecret) : text

  function refusalOf(given: GivenTools | undefined, tool: string, input: string) {
    if (!given?.tools.includes(tool)) return 'この依頼で選ばれていないツールです'
    const unregistered = unregisteredReason(dir, given)
    if (unregistered) return unregistered
    if (secretPattern?.test(input)) return '隔離エージェントに渡した認証が、入力に含まれています'
  }

  async function finish(callId: string, running: Promise<ToolResult>) {
    const { reply, reason, ...result } = await running
    try {
      recordResult(dir, agent.id, callId, {
        ...result,
        ...(reason ? { reason: hideSecrets(reason).slice(0, maxReasonLength) } : {}),
      })
    } catch (error) {
      console.error('tool log', agent.id, error)
    }
    return reply
  }

  function callTool(server: string, tool: string, input: Record<string, unknown>) {
    const given = servers.find((item) => item.server === server)
    const inputText = JSON.stringify(input)
    const refusedBecause = refusalOf(given, tool, inputText)
    let callId
    try {
      callId = recordCall(dir, agent, {
        server: hideSecrets(server),
        tool: hideSecrets(tool),
        input: JSON.parse(hideSecrets(inputText)),
        refusedBecause,
      })
    } catch (error) {
      console.error('tool log', agent.id, error)
      return errorReply('実行履歴に記録できないため、実行しませんでした')
    }
    if (!callId) return errorReply('実行履歴が上限に達したため、実行しませんでした')
    if (refusedBecause || !given) return errorReply(refusedBecause ?? '')
    return finish(callId, runTool(isolatedDir(dir, agent.id), callId, given.url, tool, input))
  }

  async function handle(req: Request) {
    const { pathname } = new URL(req.url)
    if (!pathname.startsWith(toolPath)) return new Response(null, { status: 404 })
    if (req.method !== 'POST') return new Response(null, { status: 405 })
    const server = pathname.slice(toolPath.length)
    const body = await req.json().catch(() => null)
    if (body?.jsonrpc !== '2.0' || typeof body.method !== 'string')
      return new Response(null, { status: 400 })
    const { id, method, params } = body
    if (id === undefined) return new Response(null, { status: 202 })
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result })
    const refuse = (code: number, message: string) =>
      Response.json({ jsonrpc: '2.0', id, error: { code, message } })
    if (method === 'tools/call') {
      const input = params?.arguments ?? {}
      if (typeof params?.name !== 'string' || !isRecord(input))
        return refuse(-32602, 'Invalid params')
      return streamMessage(Promise.resolve(callTool(server, params.name, input)).then(reply))
    }
    const given = servers.find((item) => item.server === server)
    if (!given) return new Response(null, { status: 404 })
    if (method === 'initialize')
      return Response.json(
        reply({
          protocolVersion: negotiatedVersion(params?.protocolVersion),
          capabilities: { tools: {} },
          serverInfo: { name: server, version: '1.0.0' },
        }),
      )
    if (method === 'ping') return Response.json(reply({}))
    if (method !== 'tools/list') return refuse(-32601, 'Unknown method')
    try {
      return Response.json(reply({ tools: await usableTools(dir, given) }))
    } catch {
      return refuse(-32603, 'MCP サーバーからツールの一覧を取得できませんでした')
    }
  }

  rmSync(path, { force: true })
  const relay = Bun.serve({
    unix: path,
    idleTimeout: idleTimeoutSeconds,
    maxRequestBodySize: maxBodyBytes,
    fetch: handle,
    error(error) {
      console.error('tool relay', agent.id, error)
      return new Response(null, { status: 500 })
    },
  })
  chmodSync(path, 0o600)
  return relay
}
