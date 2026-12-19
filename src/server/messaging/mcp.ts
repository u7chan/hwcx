import { shortAgentId } from '../../shared/messaging'
import { validCaller } from './config'
import { type AgentMessages, destinations } from './messages'

const tools = [
  {
    name: 'list_agents',
    description: 'List hwcx agents with project, name and destination ID.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'send_message',
    description:
      'Send a message to another hwcx agent by ID. Cross-project sends require user approval. Delivery is asynchronous. For requests needing an answer, ask the recipient to reply via send_message to the ID in the [hwcx agent ID] header. Return results there without polling. Never auto-reply to acknowledgements.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, text: { type: 'string', maxLength: 16000 } },
      required: ['id', 'text'],
    },
  },
]

export async function handleMcp(req: Request, dir: string, messages: AgentMessages) {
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
  if (method === 'initialize')
    return reply({
      protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26'].includes(params?.protocolVersion)
        ? params.protocolVersion
        : '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'hwcx', version: '1.0.0' },
    })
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
              id: shortAgentId(id, agents),
              name,
              provider,
              project,
            })),
        ),
      )
    }
    if (params?.name !== 'send_message') return error(-32602, 'Unknown tool')
    const args = params.arguments
    if (typeof args?.id !== 'string' || typeof args.text !== 'string')
      return error(-32602, 'Invalid arguments')
    const status = await messages.deliver(sender, args.id, args.text, req.signal)
    return result(status, status !== 'sent' && status !== 'queued')
  } catch {
    return result('Delivery unavailable', true)
  }
}
