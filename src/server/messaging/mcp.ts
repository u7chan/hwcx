import { hwcxMcpName } from '../../shared/mcp'
import { publicAgentId } from '../../shared/messaging'
import { negotiatedVersion } from '../mcp/remote-client'
import { agentInstructions, validCaller } from './config'
import { type AgentMessages, destinations } from './messages'

export const tools = [
  {
    name: 'list_agents',
    description:
      'List hwcx agents with project, name and agent ID (hwcx_ followed by 6 hex characters).',
    inputSchema: { type: 'object', properties: {} },
  },
  ...(['request', 'respond', 'notify'] as const).map((name) => {
    const key = name === 'respond' ? 'requestId' : 'id'
    return {
      name,
      description: {
        request:
          'Ask another hwcx agent for a reply by agent ID such as hwcx_1a2b3c. Returns a requestId after delivery. Continue asynchronously without polling. The response arrives in this conversation.',
        respond:
          'Answer a received request once. Use the requestId after request in [hwcx agent SENDER request REQUEST_ID]. The server routes the response to the original conversation. Never reply to a response or notification.',
        notify:
          'Send one-way information to another hwcx agent by agent ID such as hwcx_1a2b3c. No reply expected. Do not use for questions.',
      }[name],
      inputSchema: {
        type: 'object',
        properties: { [key]: { type: 'string' }, text: { type: 'string', maxLength: 16000 } },
        required: [key, 'text'],
        additionalProperties: false,
      },
    }
  }),
]

function awaitingTrust(agentId: string, folder: string) {
  return JSON.stringify({
    status: 'awaiting_trust',
    agentId,
    folder,
    message:
      'Not delivered. The agent is waiting for the user to decide whether to trust this folder. Tell the user to open that agent in hwcx and decide there, then send this message again after they confirm. Never answer the trust prompt or change trust settings yourself.',
  })
}

export async function handleMcp(
  req: Request,
  dir: string,
  messages: AgentMessages,
  env: Record<string, string | undefined> = process.env,
) {
  const [, , sender, token] = new URL(req.url).pathname.split('/')
  if (req.headers.has('origin') || !sender || !token || !validCaller(dir, sender, token))
    return new Response(null, { status: 403 })
  if (req.method !== 'POST') return new Response(null, { status: 405 })
  const body = await req.json().catch(() => null)
  if (body?.jsonrpc !== '2.0' || typeof body.method !== 'string')
    return new Response(null, { status: 400 })
  const { id, method, params } = body
  if (id === undefined) return new Response(null, { status: 202 })
  const reply = (result: unknown) => Response.json({ jsonrpc: '2.0', id, result })
  const error = (code: number, message: string) =>
    Response.json({ jsonrpc: '2.0', id, error: { code, message } })
  if (method === 'initialize') {
    return reply({
      protocolVersion: negotiatedVersion(params?.protocolVersion),
      capabilities: { tools: {} },
      serverInfo: { name: hwcxMcpName, version: '1.0.0' },
      instructions: agentInstructions(env),
    })
  }
  if (method === 'ping') return reply({})
  if (method === 'tools/list') return reply({ tools })
  if (method !== 'tools/call') return error(-32601, 'Unknown method')
  const result = (text: string, isError = false) =>
    reply({ content: [{ type: 'text', text }], isError })
  try {
    if (params?.name === 'list_agents') {
      const agents = destinations(dir)
      if (!agents.some((a) => a.id === sender)) return result('Unknown sender', true)
      return result(
        JSON.stringify(
          agents
            .filter((a) => a.id !== sender)
            .map(({ id, name, provider, project }) => ({
              id: publicAgentId(id),
              name,
              provider,
              project,
            })),
        ),
      )
    }
    const name = params?.name
    if (!['request', 'respond', 'notify', 'send_message'].includes(name))
      return error(-32602, 'Unknown tool')
    const args = params.arguments
    const destination = name === 'respond' ? args?.requestId : args?.id
    if (typeof destination !== 'string' || typeof args.text !== 'string')
      return error(-32602, 'Invalid arguments')
    const id = crypto.randomUUID()
    const status =
      name === 'respond'
        ? await messages.respond(sender, destination, args.text, req.signal)
        : await messages.deliver(sender, destination, args.text, req.signal, {
            kind: name === 'request' ? 'request' : 'notify',
            id,
          })
    if (name === 'request' && (status === 'sent' || status === 'queued'))
      return result(JSON.stringify({ status, requestId: id }))
    if (name !== 'respond' && (status === 'blocked' || status === 'unavailable')) {
      const folder = await messages.folderAwaitingTrust(sender, destination)
      if (folder) return result(awaitingTrust(destination, folder), true)
    }
    return result(status, status !== 'sent' && status !== 'queued')
  } catch {
    return result('Delivery unavailable', true)
  }
}
