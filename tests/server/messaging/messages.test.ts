import { test, expect } from 'bun:test'
import { createSandbox } from '../../helpers'
import { HistoryEvents } from '../../../src/server/conversation/events'
import { AgentMessages } from '../../../src/server/messaging/messages'
import { handleMcp } from '../../../src/server/messaging/mcp'
import { messagingOptions, validCaller } from '../../../src/server/messaging/config'
import { findTarget, savedAgents } from '../../../src/server/projects/agents'
import { writeSettings } from '../../../src/server/settings'

async function setup(
  options: { status?: string; result?: () => Promise<'sent' | 'queued' | 'changed'> } = {},
) {
  const dir = await createSandbox()
  const sender = 'a'.repeat(24)
  const agents = savedAgents(dir)
  agents[0]!.id = sender
  writeSettings(
    dir + '/projects.json',
    ['sandbox', 'other', 'third'].map((id) => ({ id, path: dir + '/sandbox' })),
  )
  writeSettings(dir + '/agents.json', [
    ...agents,
    ...['other', 'other', 'third'].map((projectId, i) => ({
      ...agents[1],
      id: 'target' + i,
      projectId,
    })),
  ])
  messagingOptions(findTarget(dir, sender)!, true, dir)
  let thread = crypto.randomUUID()
  const sent: string[] = []
  const createMessages = () =>
    new AgentMessages(
      dir,
      new HistoryEvents(),
      async (agent) => ({
        threadPrefix: agent.id === sender ? thread : 'receiver',
        address: agent.id,
        status: options.status ?? 'idle',
        starting: false,
        context: null,
        selection: undefined,
      }),
      async (text, _events, expected, target) => {
        expect(expected).toBe('receiver')
        sent.push(target.id + ':' + text)
        return options.result ? options.result() : 'sent'
      },
    )
  let messages = createMessages()
  const controller = new AbortController()
  const send = (id: string) => messages.deliver(sender, id, 'hello', controller.signal)
  async function decide(allow: boolean) {
    await Bun.sleep(1)
    const request = messages.current()
    expect(request?.text).toBe('hello')
    messages.decide(request!.id, allow)
  }
  return {
    dir,
    sender,
    messages,
    sent,
    send,
    decide,
    controller,
    restart: () => (messages = createMessages()),
    change: () => (thread = crypto.randomUUID()),
  }
}

test('approval covers one sending conversation and one destination project', async () => {
  const { sender, send, sent, decide, change, messages } = await setup()
  expect(await send('claude')).toBe('sent')
  expect(sent).toEqual(['claude:[hwcx agent ' + sender + ']\nhello'])
  const first = send('target0')
  expect(await send('target1')).toBe('approval_pending')
  await decide(true)
  expect(await first).toBe('sent')
  expect(await send('target1')).toBe('sent')
  const third = send('target2')
  await decide(false)
  expect(await third).toBe('denied')
  change()
  const next = send('target0')
  await decide(false)
  expect(await next).toBe('denied')
  expect(messages.current()).toBeNull()
  expect(sent).toHaveLength(3)
})

test('server restart retains an approved conversation', async () => {
  const { send, decide, restart } = await setup()
  const first = send('target0')
  await decide(true)
  expect(await first).toBe('sent')
  restart()
  expect(await send('target1')).toBe('sent')
})

test('a changed conversation or a disconnected caller cannot deliver pending messages', async () => {
  const { messages, send, change, decide, controller, sent } = await setup()
  const first = send('target0')
  await Bun.sleep(1)
  change()
  await decide(true)
  expect(await first).toBe('changed')
  const next = send('target0')
  await Bun.sleep(1)
  controller.abort()
  expect(await next).toBe('denied')
  expect(messages.current()).toBeNull()
  expect(sent).toEqual([])
})

test('MCP authenticates the sender and exposes only listing and messaging', async () => {
  const { dir, messages, sender, sent } = await setup()
  const config = messagingOptions(findTarget(dir, sender)!, true, dir)
  const url = JSON.parse(config[1]!.split('=')[1]!)
  const call = (method: string, params = {}, endpoint = url) =>
    handleMcp(
      new Request(endpoint, {
        method: 'POST',
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
      dir,
      messages,
    )
  expect((await call('tools/list', {}, url + '0')).status).toBe(403)
  const list = await (await call('tools/list')).json()
  expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual([
    'list_agents',
    'send_message',
  ])
  const recipient = 'deadbeef0123456789abcdef'
  writeSettings(
    dir + '/agents.json',
    savedAgents(dir).map((a) => (a.id === 'agy' ? { ...a, id: recipient } : a)),
  )
  const agents = await (await call('tools/call', { name: 'list_agents' })).json()
  expect(agents.result.content[0].text).toContain('deadbe')
  expect(agents.result.content[0].text).not.toContain(recipient)
  expect(agents.result.content[0].text).toContain('target1')
  expect(agents.result.content[0].text).not.toContain(sender)
  await call('tools/call', {
    name: 'send_message',
    arguments: { id: 'claude', text: '/clear', sender: 'target0' },
  })
  expect(sent).toEqual(['claude:[hwcx agent ' + sender + ']\n/clear'])
})

test('a short ID resolves globally before checking project permissions', async () => {
  const { dir, send, decide, sent } = await setup()
  const agents = savedAgents(dir)
  const id = 'abcdef0123456789abcdef01'
  writeSettings(
    dir + '/agents.json',
    agents.map((a) =>
      a.id === 'target0'
        ? { ...a, id }
        : a.id === 'claude'
          ? { ...a, id: 'abcdef99' + id.slice(8) }
          : a,
    ),
  )
  expect(await send('abcdef')).toBe('ambiguous')
  expect(await send('abcde')).toBe('unavailable')
  expect(await send('aaaaaa')).toBe('invalid')
  const first = send('abcdef01')
  await decide(false)
  expect(await first).toBe('denied')
  expect(sent).toEqual([])
  const second = send('abcdef01')
  await decide(true)
  expect(await second).toBe('sent')
  expect(await send(id)).toBe('sent')
})

test('a blocked destination never requests approval', async () => {
  const { messages, send } = await setup({ status: 'blocked' })
  expect(await send('target0')).toBe('blocked')
  expect(messages.current()).toBeNull()
})

test('approval remains exclusive during delivery and is not saved after failure', async () => {
  const delivery = Promise.withResolvers<'changed'>()
  const started = Promise.withResolvers<void>()
  const { messages, send, decide } = await setup({
    result: () => {
      started.resolve()
      return delivery.promise
    },
  })
  const first = send('target0')
  await Bun.sleep(1)
  const id = messages.current()!.id
  expect(messages.decide(id, true)).toBe(true)
  expect(messages.decide(id, true)).toBe(false)
  await started.promise
  expect(await send('target1')).toBe('approval_pending')
  delivery.resolve('changed')
  expect(await first).toBe('changed')
  const retry = send('target1')
  await decide(false)
  expect(await retry).toBe('denied')
})

test('queued agent sends are available to conversation stop and queue display', async () => {
  const { messages, sender, send } = await setup({
    status: 'working',
    result: async () => 'queued',
  })
  expect(await send('agy')).toBe('queued')
  expect(messages.queues.joinedText('agy')).toBe('[hwcx agent ' + sender + ']\nhello')
  expect(
    messages.queues.waiting('agy', { working: true, blocked: false, messages: [] }),
  ).toHaveLength(1)
})

test('Antigravity receives only its plugin directory and legacy tokens are invalid', async () => {
  const { dir } = await setup()
  const id = 'b'.repeat(24)
  writeSettings(
    dir + '/agents.json',
    savedAgents(dir).map((a) => (a.id === 'agy' ? { ...a, id } : a)),
  )
  const agent = findTarget(dir, id)!
  const [, workspace] = messagingOptions(agent, true, dir)
  expect(workspace).toBe(dir + '/messaging/agy-' + id + '/plugin')
  expect(await Bun.file(workspace + '/token.json').exists()).toBe(false)
  const config = await Bun.file(workspace + '/.agents/plugins/hwcx/mcp_config.json').json()
  const token = config.mcpServers.hwcx.serverUrl.split('/').at(-1)
  expect(validCaller(dir, id, token)).toBe(true)
  await Bun.write(dir + '/messaging/' + id + '/token.json', JSON.stringify('legacy'))
  expect(validCaller(dir, id, 'legacy')).toBe(false)
})
