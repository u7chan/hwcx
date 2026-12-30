import { rmSync } from 'node:fs'
import { test, expect } from 'bun:test'
import { createSandbox } from '../../helpers'
import { HistoryEvents } from '../../../src/server/conversation/events'
import { AgentMessages, destinations } from '../../../src/server/messaging/messages'
import { handleMcp } from '../../../src/server/messaging/mcp'
import { messagingOptions, validCaller } from '../../../src/server/messaging/config'
import { findTarget, removeAgent, savedAgents } from '../../../src/server/projects/agents'
import { sendMessage } from '../../../src/server/terminal/messages'
import { writeSettings } from '../../../src/server/settings'
import { publicAgentId } from '../../../src/shared/messaging'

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

test('destinations follow project and agent order and use the latest display names', async () => {
  const dir = await createSandbox()
  try {
    const [codex, claude, agy] = savedAgents(dir)
    writeSettings(dir + '/projects.json', [
      { id: 'other', path: dir + '/second' },
      { id: 'sandbox', path: dir + '/sandbox' },
    ])
    writeSettings(dir + '/agents.json', [
      agy,
      { ...claude, projectId: 'other' },
      codex,
      { ...codex, id: 'orphan', projectId: 'removed' },
    ])
    expect(destinations(dir).map(({ id }) => id)).toEqual(['claude', 'agy', 'codex'])
    writeSettings(dir + '/agent-names.json', { 'other/claude': 'レビュー担当' })
    expect(destinations(dir)[0]).toEqual({
      id: 'claude',
      name: 'レビュー担当',
      provider: 'claude',
      project: 'second',
      projectId: 'other',
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('approval covers one sending conversation and one destination project', async () => {
  const { send, sent, decide, change, messages } = await setup()
  expect(await send('claude')).toBe('sent')
  expect(sent[0]).toMatch(
    new RegExp('^claude:\\[hwcx agent hwcx_aaaaaa notify [a-f0-9-]{36}\\]\\nhello$'),
  )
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
    'request',
    'respond',
    'notify',
  ])
  const recipient = 'deadbeef0123456789abcdef'
  writeSettings(
    dir + '/agents.json',
    savedAgents(dir).map((a) => (a.id === 'agy' ? { ...a, id: recipient } : a)),
  )
  const agents = await (await call('tools/call', { name: 'list_agents' })).json()
  expect(agents.result.content[0].text).toContain('"hwcx_deadbe"')
  expect(agents.result.content[0].text).not.toContain(recipient)
  expect(agents.result.content[0].text).not.toContain('hwcx_aaaaaa')
  await call('tools/call', {
    name: 'send_message',
    arguments: { id: 'claude', text: '/clear', sender: 'target0' },
  })
  expect(sent[0]).toContain('claude:[hwcx agent hwcx_aaaaaa notify ')
  expect(sent[0]).toEndWith(']\n/clear')
})

test('an agent ID resolves globally before checking project permissions', async () => {
  const { dir, send, decide, sent } = await setup()
  const agents = savedAgents(dir)
  const id = 'abcdef0123456789abcdef01'
  const withTarget = agents.map((a) => (a.id === 'target0' ? { ...a, id } : a))
  writeSettings(
    dir + '/agents.json',
    withTarget.map((a) => (a.id === 'claude' ? { ...a, id: 'abcdef99' + id.slice(8) } : a)),
  )
  expect(await send('hwcx_abcdef')).toBe('ambiguous')
  writeSettings(dir + '/agents.json', withTarget)
  expect(await send('hwcx_abcde')).toBe('unavailable')
  expect(await send('abcdef01')).toBe('unavailable')
  expect(await send('hwcx_aaaaaa')).toBe('invalid')
  const first = send('hwcx_abcdef')
  await decide(false)
  expect(await first).toBe('denied')
  expect(sent).toEqual([])
  const second = send('abcdef')
  await decide(true)
  expect(await second).toBe('sent')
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
  expect(messages.queues.joinedText('agy')).toContain(
    '[hwcx agent ' + publicAgentId(sender) + ' notify ',
  )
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

test('request and response are paired on both sides, restricted to their threads and persisted', async () => {
  const { dir, sender } = await setup()
  const peer = 'b'.repeat(24)
  writeSettings(
    dir + '/agents.json',
    savedAgents(dir).map((a) => (a.id === 'claude' ? { ...a, id: peer } : a)),
  )
  const sessions = new Map([
    [sender, crypto.randomUUID()],
    [peer, crypto.randomUUID()],
  ])
  const original = sessions.get(sender)!
  const received = new Map<string, string>()
  const create = () =>
    new AgentMessages(
      dir,
      new HistoryEvents(),
      async (a) => ({
        threadPrefix: sessions.get(a.id),
        address: a.id,
        status: 'idle',
        starting: false,
        context: null,
        selection: undefined,
      }),
      async (text, _events, _expected, target) => {
        received.set(target.id, text)
        return 'sent'
      },
    )
  const signal = new AbortController().signal
  let service = create()
  const id = crypto.randomUUID()
  expect(await service.deliver(sender, peer, 'question', signal, { kind: 'request', id })).toBe(
    'sent',
  )
  const history = (agent: string) =>
    service.exchanges.history(
      agent,
      sessions.get(agent)!,
      received.has(agent)
        ? [{ role: 'user', timestampMs: Date.now(), text: received.get(agent)! }]
        : [],
      [],
    ).messages
  expect(history(sender)[0].exchange?.paired).toBeUndefined()
  expect(history(peer)[0].text).toBe('question')
  service = create()
  expect(await service.respond(sender, id, 'fake', signal)).toBe('unknown_request')
  sessions.set(sender, crypto.randomUUID())
  expect(history(sender)).toEqual([])
  expect(await service.respond(peer, id, 'late', signal)).toBe('changed')
  sessions.set(sender, original)
  const reply = service.respond(peer, id, '回答です', signal)
  expect(await service.respond(peer, id, 'duplicate', signal)).toBe('already_answered')
  expect(await reply).toBe('sent')
  service = create()
  expect(await service.respond(peer, id, 'duplicate', signal)).toBe('already_answered')
  for (const agent of [sender, peer]) {
    const items = history(agent)
    expect(items.map((m) => m.text)).toEqual(['question', '回答です'])
    expect(items.map((m) => m.exchange?.direction)).toEqual(
      agent === sender ? ['to', 'from'] : ['from', 'to'],
    )
    expect(items.every((m) => m.exchange?.id === id && m.exchange.paired)).toBe(true)
  }
  const notify = crypto.randomUUID()
  expect(await service.deliver(sender, peer, 'FYI', signal, { kind: 'notify', id: notify })).toBe(
    'sent',
  )
  expect(await service.respond(peer, notify, 'bad', signal)).toBe('unknown_request')
})

test('MCP returns a request ID and routes respond to the requester without accepting a redirect', async () => {
  const { dir, sender } = await setup()
  const peer = 'b'.repeat(24)
  writeSettings(
    dir + '/agents.json',
    savedAgents(dir).map((a) => (a.id === 'claude' ? { ...a, id: peer } : a)),
  )
  const calls: string[] = []
  const sessions: Record<string, string> = {
    [sender]: crypto.randomUUID(),
    [peer]: crypto.randomUUID(),
  }
  let fail = false
  const service = new AgentMessages(
    dir,
    new HistoryEvents(),
    async (a) => ({
      threadPrefix: sessions[a.id],
      address: a.id,
      status: 'idle',
      starting: false,
      context: null,
      selection: undefined,
    }),
    async (text, _events, _expected, target) => {
      if (fail) return 'changed'
      calls.push(target.id + ':' + text)
      return 'sent'
    },
  )
  const invoke = async (agent: string, name: string, args: object) => {
    const config = messagingOptions(findTarget(dir, agent)!, true, dir)[1]
    const url =
      agent === sender ? JSON.parse(config.split('=')[1]) : JSON.parse(config).mcpServers.hwcx.url
    const res = await handleMcp(
      new Request(url, {
        method: 'POST',
        body: JSON.stringify({
          id: 1,
          jsonrpc: '2.0',
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      }),
      dir,
      service,
    )
    return (await res.json()).result.content[0].text
  }
  const { requestId, status } = JSON.parse(
    await invoke(sender, 'request', { id: publicAgentId(peer), text: 'check' }),
  )
  expect(status).toBe('sent')
  expect(calls).toEqual([
    peer + ':[hwcx agent ' + publicAgentId(sender) + ' request ' + requestId + ']\ncheck',
  ])
  const before = sessions[peer]
  sessions[peer] = crypto.randomUUID()
  expect(await invoke(peer, 'respond', { requestId, text: 'wrong session' })).toBe('changed')
  sessions[peer] = before
  fail = true
  expect(await invoke(peer, 'respond', { requestId, text: 'failure' })).toBe('changed')
  fail = false
  expect(await invoke(peer, 'respond', { requestId, id: 'target0', text: 'done' })).toBe('sent')
  expect(calls[1]).toBe(
    sender + ':[hwcx agent ' + publicAgentId(peer) + ' response ' + requestId + ']\ndone',
  )
  expect(await invoke(peer, 'notify', { id: publicAgentId(sender), text: 'progress' })).toBe('sent')
  expect(calls[2]).toContain(sender + ':[hwcx agent ' + publicAgentId(peer) + ' notify ')
})

test('Antigravity combined input keeps user text and separate cards for each queued delivery', async () => {
  const { messages, sender, sent } = await setup({
    status: 'working',
    result: async () => 'queued',
  })
  const signal = new AbortController().signal
  for (const kind of ['request', 'notify'] as const) {
    expect(
      await messages.deliver(sender, 'agy', kind + '\nbody', signal, {
        kind,
        id: crypto.randomUUID(),
      }),
    ).toBe('queued')
  }
  const incoming = sent.map((line) => line.slice(4))
  const text = ['first', incoming[0], incoming[1], 'last'].join('\n')
  const { messages: items } = messages.exchanges.history(
    'agy',
    'receiver',
    [{ role: 'user', text, timestampMs: 1000 }],
    [],
  )
  expect(items.map((m) => m.text)).toEqual(['first', 'request\nbody', 'notify\nbody', 'last'])
  expect(items.map((m) => m.exchange?.kind)).toEqual([undefined, 'request', 'notify', undefined])
  expect(items.map((m) => m.continuesMessage)).toEqual([undefined, true, true, true])
  expect(
    messages.exchanges.history('agy', 'changed', [{ role: 'user', text, timestampMs: 1000 }], [])
      .messages,
  ).toHaveLength(1)
})

test('new Codex threads can receive requests before their short title resolves', async () => {
  const { dir, sender } = await setup()
  const id = 'c'.repeat(24)
  writeSettings(dir + '/agents.json', [...savedAgents(dir), { ...savedAgents(dir)[0], id }])
  const thread = crypto.randomUUID()
  const service = new AgentMessages(
    dir,
    new HistoryEvents(),
    async (a) => ({
      threadPrefix: a.id === sender ? thread : thread.slice(0, 18),
      status: 'idle',
      starting: false,
      address: a.id,
      context: null,
      selection: undefined,
    }),
    async (_text, _events, expected) => {
      expect(expected).toBe(thread.slice(0, 18))
      return 'sent'
    },
    async () => undefined,
  )
  const requestId = crypto.randomUUID()
  expect(
    await service.deliver(sender, id, 'hello', new AbortController().signal, {
      kind: 'request',
      id: requestId,
    }),
  ).toBe('sent')
  expect(service.exchanges.request(requestId)?.targetSession).toBeNull()
})

test('MCP initialize always explains how to respond and adds preview instructions only when HWCX_PREVIEW_PORTS is set', async () => {
  const { dir, messages, sender } = await setup()
  const config = messagingOptions(findTarget(dir, sender)!, true, dir)
  const url = JSON.parse(config[1]!.split('=')[1]!)
  const init = async (env: Record<string, string | undefined>) => {
    const res = await handleMcp(
      new Request(url, {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-06-18' },
        }),
      }),
      dir,
      messages,
      env,
    )
    return (await res.json()).result
  }

  for (const env of [
    {},
    { HWCX_PREVIEW_PORTS: '   ', HWCX_PREVIEW_URLS: 'http://192.0.2.1:{port}' },
  ]) {
    const { instructions } = await init(env)
    expect(instructions).toContain('hwcx respond tool')
    expect(instructions).toContain('serve it only as static files')
    expect(instructions).not.toContain('call_mcp_tool')
    expect(instructions).not.toContain('dev server')
  }

  const portsOnly = await init({ HWCX_PREVIEW_PORTS: ' 3100-3109 ' })
  expect(portsOnly.instructions).toContain('hwcx respond tool')
  expect(portsOnly.instructions).toContain('0.0.0.0')
  expect(portsOnly.instructions).toContain('3100-3109')
  expect(portsOnly.instructions).not.toContain('Share')

  const singleUrl = await init({
    HWCX_PREVIEW_PORTS: '3100-3109',
    HWCX_PREVIEW_URLS: 'https://preview-{port}.preview.home.arpa',
  })
  expect(singleUrl.instructions).toContain(
    "Allow .preview.home.arpa in the dev server's allowedHosts (for Vite: server.allowedHosts: ['.preview.home.arpa']).",
  )
  expect(singleUrl.instructions).toContain(
    'Share the preview URL using https://preview-{port}.preview.home.arpa',
  )

  const multiUrl = await init({
    HWCX_PREVIEW_PORTS: '3100-3109',
    HWCX_PREVIEW_URLS: ' http://192.0.2.10:{port} , , http://198.51.100.10:{port} ',
  })
  expect(multiUrl.instructions).toContain(
    'Share all preview URLs using http://192.0.2.10:{port}, http://198.51.100.10:{port}',
  )
  expect(multiUrl.instructions).not.toContain('allowedHosts')
})

test('Antigravity plugin rules always explain how to respond and follow the preview env', async () => {
  const { dir } = await setup()
  const id = 'd'.repeat(24)
  writeSettings(
    dir + '/agents.json',
    savedAgents(dir).map((a) => (a.id === 'agy' ? { ...a, id } : a)),
  )
  const agent = findTarget(dir, id)!
  const [, workspace] = messagingOptions(agent, true, dir, {})
  const rulesFile = workspace + '/.agents/plugins/hwcx/rules/AGENTS.md'
  const withoutPreview = await Bun.file(rulesFile).text()
  expect(withoutPreview).toContain('hwcx respond tool')
  expect(withoutPreview).toContain('call_mcp_tool with ServerName "hwcx_hwcx", ToolName "respond"')
  expect(withoutPreview).toContain('If calling the hwcx respond tool through call_mcp_tool fails')
  expect(withoutPreview).toContain('define_subagent with EnableMCPTools set to true')
  expect(withoutPreview).not.toContain('dev server')

  messagingOptions(agent, true, dir, {
    HWCX_PREVIEW_PORTS: '3100-3109',
    HWCX_PREVIEW_URLS:
      'https://preview-{port}.preview.home.arpa,http://192.0.2.10:{port},http://198.51.100.10:{port}',
  })
  const text = await Bun.file(rulesFile).text()
  expect(text).toContain('hwcx respond tool')
  expect(text).toContain('0.0.0.0')
  expect(text).toContain('3100-3109')
  expect(text).toContain("server.allowedHosts: ['.preview.home.arpa']")
  expect(text).toContain(
    'https://preview-{port}.preview.home.arpa, http://192.0.2.10:{port}, http://198.51.100.10:{port}',
  )

  messagingOptions(agent, true, dir, {})
  expect(await Bun.file(rulesFile).text()).toBe(withoutPreview)
})

async function setupDelegation() {
  const dir = await createSandbox()
  const sent: string[] = []
  const started: string[] = []
  const instructed: string[] = []
  const instructionsBeforeStart: number[] = []
  const source = {
    thread: 'source',
    accepts: true,
    rejections: [] as ('unavailable' | 'working' | 'changed')[],
    fails: false,
  }
  const recipient: { status?: string; thread?: string } = {}
  const messages = new AgentMessages(
    dir,
    new HistoryEvents(),
    async ({ id }) => ({
      threadPrefix: id === 'claude' ? source.thread : recipient.thread,
      address: id,
      status: id === 'claude' ? 'idle' : recipient.status,
      starting: false,
      context: null,
      selection: undefined,
    }),
    async (text, _events, expected, { id }) => {
      if (id === 'claude') {
        if (source.fails) throw new Error('unknown')
        const rejection = source.rejections.shift()
        if (rejection) return rejection
        if (!source.accepts || expected !== source.thread) return 'blocked'
        instructed.push(text)
        return 'sent'
      }
      sent.push(text)
      return 'sent'
    },
    undefined,
    async ({ id }) => {
      started.push(id)
      recipient.thread = 'started'
    },
  )
  const prompt = {
    id: 'review',
    name: 'レビュー',
    text: '差分を確認',
    icon: 'search',
    acceptsMessage: true,
    sourceInstruction: '回答が届いたら修正する',
  } as const
  const timings = { startupMs: 40, retryMs: 5, waitMs: 400, checkMs: 5 }
  const confirming = Promise.withResolvers<void>()
  const conversation = {
    sourceSession: 'source',
    onConfirming: confirming.resolve,
    onInstructing: () => void instructionsBeforeStart.push(instructed.length),
  }
  return {
    dir,
    messages,
    sent,
    started,
    instructed,
    instructionsBeforeStart,
    conversation,
    source,
    recipient,
    confirming: confirming.promise,
    delegate: (message?: string) =>
      messages.delegate('claude', 'agy', prompt, message, conversation, timings),
  }
}

test('a delegated prompt is sent once the new agent has started', async () => {
  const { messages, sent, instructed, recipient, delegate } = await setupDelegation()
  expect(await messages.currentSession('claude')).toBe('source')
  expect(await messages.currentSession('missing')).toBeUndefined()
  const delegated = delegate()
  await Bun.sleep(10)
  Object.assign(recipient, { status: 'idle', thread: 'recipient' })
  expect(await delegated).toBe('sent')
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatch(/^\[hwcx agent hwcx_claude request [a-f0-9-]{36}\]\n差分を確認\n/)
  expect(sent[0]).toContain('「レビュー」への回答')
  expect(sent[0]).not.toContain('追加メッセージ')
  expect(sent[0]).not.toContain('回答が届いたら修正する')
  expect(instructed).toHaveLength(1)
  expect(instructed[0]).toMatch(/（hwcx_agy）に「レビュー」を送りました/)
  expect(instructed[0]).toEndWith('回答が届いたら修正する')
})

test('the source is instructed again after its terminal rejected the message', async () => {
  const { sent, instructed, source, recipient, delegate } = await setupDelegation()
  source.rejections = ['unavailable', 'working', 'changed']
  Object.assign(recipient, { status: 'idle', thread: 'recipient' })
  expect(await delegate()).toBe('sent')
  expect(sent).toHaveLength(1)
  expect(instructed).toHaveLength(1)
})

test('a delegated prompt reports when the source could not be instructed', async () => {
  const { sent, instructed, source, recipient, delegate } = await setupDelegation()
  source.accepts = false
  Object.assign(recipient, { status: 'idle', thread: 'recipient' })
  expect(await delegate()).toBe('sentWithoutSourceInstruction')
  expect(sent).toHaveLength(1)
  expect(instructed).toEqual([])
})

test('an instruction is announced before it is sent and its unknown result is reported', async () => {
  const { instructed, instructionsBeforeStart, source, recipient, delegate } =
    await setupDelegation()
  Object.assign(recipient, { status: 'idle', thread: 'recipient' })
  expect(await delegate()).toBe('sent')
  expect(instructionsBeforeStart).toEqual([0])
  expect(instructed).toHaveLength(1)
  source.fails = true
  expect(await delegate()).toBe('sourceInstructionUnconfirmed')
})

test('an instruction that could not be announced is not sent', async () => {
  const { instructed, conversation, recipient, delegate } = await setupDelegation()
  Object.assign(recipient, { status: 'idle', thread: 'recipient' })
  conversation.onInstructing = () => {
    throw new Error('disk')
  }
  expect(await delegate()).toBe('sentWithoutSourceInstruction')
  expect(instructed).toEqual([])
})

test('a message to an agent awaiting folder trust is not sent and names only the folder to trust', async () => {
  const dir = await createSandbox()
  try {
    const root = dir + '/sandbox'
    const linked = dir + '/linked'
    await Bun.$`git -C ${root} -c user.name=test -c user.email=test@example.com commit -q --allow-empty -m init`
    await Bun.$`git -C ${root} worktree add -q -b feat/test ${linked}`.quiet()
    const sender = 'a'.repeat(24)
    writeSettings(
      dir + '/agents.json',
      savedAgents(dir).map((agent) =>
        agent.id === 'claude'
          ? { ...agent, id: sender }
          : agent.id === 'codex'
            ? { ...agent, worktreeId: linked }
            : agent,
      ),
    )
    const source: { thread?: string } = { thread: 'source' }
    const recipient: { status?: string; thread?: string } = {}
    const sent: string[] = []
    let screen = ''
    const messages = new AgentMessages(
      dir,
      new HistoryEvents(),
      async ({ id }) => ({
        threadPrefix: id === sender ? source.thread : recipient.thread,
        address: id,
        status: id === sender ? 'idle' : recipient.status,
        starting: false,
        context: null,
        selection: undefined,
      }),
      async (text) => {
        sent.push(text)
        return 'sent'
      },
      async (threadPrefix) => threadPrefix,
      undefined,
      async () => screen,
    )
    const config = messagingOptions(findTarget(dir, sender)!, true, dir)[1]!
    const { url } = JSON.parse(config).mcpServers.hwcx
    const call = async (name: string, id: string) => {
      const response = await handleMcp(
        new Request(url, {
          method: 'POST',
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: { id, text: 'hello' } },
          }),
        }),
        dir,
        messages,
      )
      const { content, isError } = (await response.json()).result
      return { text: content[0].text as string, isError }
    }
    const codexAsking = '  Folder access\n  ' + linked + '\n\n› 1. Trust and continue'
    const repositoryNote = '\n  Trusting will apply to the repository root:\n  ' + root + '\n'
    for (const [asking, folder] of [
      [codexAsking, linked],
      [codexAsking.replace('\n\n', '\n' + repositoryNote + '\n'), root],
    ] as const) {
      screen = asking
      for (const [name, status] of [
        ['request', undefined],
        ['notify', undefined],
        ['request', 'blocked'],
      ] as const) {
        recipient.status = status
        const { text, isError } = await call(name, 'codex')
        expect(isError).toBe(true)
        expect(JSON.parse(text)).toMatchObject({
          status: 'awaiting_trust',
          agentId: 'codex',
          folder,
        })
      }
    }
    source.thread = undefined
    expect((await call('request', 'codex')).text).toBe('unavailable')
    source.thread = 'source'
    const running = savedAgents(dir)
    writeSettings(
      dir + '/agents.json',
      running.map((agent) => (agent.id === sender ? { ...agent, paused: true } : agent)),
    )
    expect((await call('request', 'codex')).text).toBe('unavailable')
    writeSettings(dir + '/agents.json', running)
    recipient.thread = 'recipient'
    recipient.status = 'blocked'
    expect((await call('request', 'codex')).text).toBe('blocked')
    recipient.thread = undefined
    screen = 'Do you want to proceed?'
    expect((await call('request', 'codex')).text).toBe('blocked')
    expect(sent).toEqual([])
    recipient.thread = 'recipient'
    recipient.status = 'idle'
    expect(JSON.parse((await call('request', 'codex')).text).status).toBe('sent')
    expect(sent).toHaveLength(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a delegated prompt is not sent once the source has switched since it was accepted', async () => {
  const beforeStart = await setupDelegation()
  beforeStart.source.thread = 'another'
  Object.assign(beforeStart.recipient, { status: 'idle', thread: 'recipient' })
  expect(await beforeStart.delegate()).toBe('sourceSwitched')
  const duringStart = await setupDelegation()
  const delegated = duringStart.delegate()
  await Bun.sleep(10)
  duringStart.source.thread = 'another'
  Object.assign(duringStart.recipient, { status: 'idle', thread: 'recipient' })
  expect(await delegated).toBe('sourceSwitched')
  for (const { sent, instructed } of [beforeStart, duringStart])
    expect([...sent, ...instructed]).toEqual([])
})

test('a delegated prompt blocked by a trust prompt is sent once after the user confirms', async () => {
  const { sent, started, instructed, recipient, confirming, delegate } = await setupDelegation()
  recipient.status = 'blocked'
  const delegated = delegate('互換性を重点的に')
  await confirming
  await Bun.sleep(30)
  expect([...sent, ...instructed]).toEqual([])
  recipient.status = 'idle'
  expect(await delegated).toBe('sent')
  expect(instructed).toHaveLength(1)
  expect(started).toEqual(['agy'])
  expect(sent).toHaveLength(1)
  expect(sent[0]).toEndWith('こちらを優先）\n\n互換性を重点的に')
})

test('a waiting prompt is dropped when either conversation is gone or the wait expires', async () => {
  const confirm = { status: 'idle', thread: 'recipient' }
  const switched = await setupDelegation()
  const closed = await setupDelegation()
  const expired = await setupDelegation()
  const all = [switched, closed, expired]
  for (const { recipient } of all) recipient.status = 'blocked'
  const results = all.map(({ delegate }) => delegate())
  await Promise.all(all.map(({ confirming }) => confirming))
  switched.source.thread = 'another'
  removeAgent(closed.dir, 'agy')
  Object.assign(switched.recipient, confirm)
  Object.assign(closed.recipient, confirm)
  expect(await Promise.all(results)).toEqual(['sourceSwitched', 'failed', 'expired'])
  Object.assign(expired.recipient, confirm)
  await Bun.sleep(50)
  expect(all.flatMap(({ sent, instructed }) => [...sent, ...instructed])).toEqual([])
})

async function setupMessageToSource() {
  const dir = await createSandbox()
  const typed: string[] = []
  const terminal = {
    address: 't1',
    threadPrefix: 'source',
    status: 'done' as string,
    completedTurns: 3,
    starting: false,
    context: null,
    selection: undefined,
  }
  const competing = {
    beforeRetry: () => {},
    beforeTyping: () => {},
    attempts: 0,
  }
  const events = new HistoryEvents()
  const find = async () => ({ ...terminal })
  const typing = {
    find,
    submitText: (_address: string, text: string) => {
      typed.push(text)
      return { reply: Promise.resolve('sent' as const), close: () => {} }
    },
  } as unknown as Parameters<typeof sendMessage>[4]
  const messages = new AgentMessages(
    dir,
    events,
    find,
    async (text, _events, expected, agent, _terminal, canSendTo) => {
      if (competing.attempts++ === 0) {
        competing.beforeRetry()
        return 'working'
      }
      competing.beforeTyping()
      return sendMessage(text, events, expected, agent, typing, canSendTo)
    },
  )
  const source = findTarget(dir, 'claude')!
  return {
    terminal,
    competing,
    typed,
    send: () => messages.sendWhenStopped(source, 'source', '伝言', { startupMs: 40, retryMs: 5 }),
  }
}

test('a message for a stopped source is not queued behind work that started meanwhile', async () => {
  for (const moment of ['beforeRetry', 'beforeTyping'] as const)
    for (const status of ['working', 'blocked']) {
      const { terminal, competing, typed, send } = await setupMessageToSource()
      competing[moment] = () => void (terminal.status = status)
      expect(await send()).toMatchObject({ state: 'busy', terminal: { status } })
      expect(typed).toEqual([])
    }
})

test('a message for a stopped source reports the turns completed right before it was typed', async () => {
  for (const moment of ['beforeRetry', 'beforeTyping'] as const) {
    const { terminal, competing, typed, send } = await setupMessageToSource()
    competing[moment] = () => void (terminal.completedTurns = 4)
    expect(await send()).toMatchObject({ state: 'sent', terminal: { completedTurns: 4 } })
    expect(typed).toEqual(['伝言'])
  }
})

test('a message for a stopped source is not typed into another conversation', async () => {
  const { terminal, competing, typed, send } = await setupMessageToSource()
  competing.beforeRetry = () => void (terminal.threadPrefix = 'other')
  expect(await send()).toBe('switched')
  expect(typed).toEqual([])
})
