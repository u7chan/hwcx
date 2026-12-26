import { isStartingTerminal } from '../../../src/server/terminal/terminal'
import { expect, test } from 'bun:test'
import { HistoryEvents } from '../../../src/server/conversation/events'
import type { Message } from '../../../src/server/conversation/history'
import {
  readSendResult,
  startAgyConversation,
  sendMessage,
  sendQueuedNow,
  stopMessage,
  trustFolder,
} from '../../../src/server/terminal/messages'
import type { Provider } from '../../../src/shared/project'

type Terminal = NonNullable<Parameters<typeof sendMessage>[4]>
type Found = NonNullable<Awaited<ReturnType<Terminal['find']>>>
type Reply = Awaited<ReturnType<Terminal['submitText']>['reply']>

const current = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const lockedScreen = [
  '🔒 This conversation is open in another app',
  'Close it there and press R to continue here.',
  'r retry   f fork',
].join('\n')

function prepare(
  cli: Provider,
  {
    before = {},
    after = {},
    reply = 'sent',
    screen = '',
    newTitle,
    switchedAfterMs = 0,
    interrupts = true,
    messages = [],
  }: {
    before?: Partial<Found> | null
    after?: Partial<Found>
    reply?: Reply | 'none'
    screen?: string
    newTitle?: string
    switchedAfterMs?: number
    interrupts?: boolean
    messages?: Message[]
  } = {},
) {
  const idle: Found = {
    address: 't1',
    threadPrefix: current,
    starting: false,
    selection: undefined,
    context: null,
    status: 'idle',
  }
  const submitted: { text: string; onlyWhenIdle: boolean }[] = []
  const pressed: string[] = []
  const restarted: (string | undefined)[] = []
  let closed = 0
  let waitedMs = 0
  let interrupted = 0
  const events = new HistoryEvents()
  const terminal: Terminal = {
    find: async () => {
      if (!before) return undefined
      const operated = submitted.length > 0 || interrupted > 0
      return { ...idle, ...before, ...(operated && waitedMs >= switchedAfterMs ? after : {}) }
    },
    restart: async (_, resume) => {
      restarted.push(resume?.thread)
      return { address: 't1', resumed: true }
    },
    interrupt: async () => {
      interrupted++
      return interrupts
    },
    sleep: async (ms) => {
      waitedMs += Number(ms)
    },
    readScreen: async () => screen,
    readMessages: async () => messages,
    pressKeys: async (_, ...keys) => {
      pressed.push(...keys)
    },
    submitText: (address, text, onlyWhenIdle) => {
      submitted.push({ text, onlyWhenIdle })
      if (newTitle) setTimeout(() => events.onTitle.get(address)?.(newTitle))
      return {
        reply: reply === 'none' ? new Promise<never>(() => {}) : Promise.resolve(reply),
        close: () => {
          closed++
        },
      }
    },
  }
  const agent = { id: crypto.randomUUID(), cli, cwd: '/test/repo', name: 'hwcx-test' }
  return {
    starting: () => isStartingTerminal(agent.id),
    start: () => startAgyConversation(agent, 't1', events, terminal),
    submitted,
    pressed,
    restarted,
    events,
    closed: () => closed,
    interrupted: () => interrupted,
    sendQueuedNow: () => sendQueuedNow(agent, current, terminal),
    stop: (returnedText: string, compacting = false) =>
      stopMessage(agent, current, returnedText, compacting, terminal),
    send: (text: string, expected: string | undefined = current) =>
      sendMessage(text, events, expected, agent, terminal),
    sendToUnknownThread: (text: string) => sendMessage(text, events, undefined, agent, terminal),
  }
}

test('new agy starts one empty conversation on its own idle terminal', async () => {
  const before = { threadPrefix: undefined, starting: true }
  const ready = prepare('agy', { before, after: { threadPrefix: other }, reply: 'none' })
  const start = ready.start()
  expect(ready.starting()).toBe(true)
  await start
  expect(ready.starting()).toBe(false)
  expect(ready.submitted).toEqual([{ text: '/new', onlyWhenIdle: true }])
  for (const state of [
    { threadPrefix: current },
    { address: 't2' },
    { status: 'blocked' },
    { status: 'working' },
    { status: undefined },
  ]) {
    const skipped = prepare('agy', { before: { ...before, ...state } })
    await skipped.start()
    expect(skipped.submitted).toEqual([])
  }
  const claude = prepare('claude', { before })
  await claude.start()
  expect(claude.submitted).toEqual([])
})

test('a message goes to an idle agent and waits in the queue of a working one', async () => {
  const idle = prepare('claude')
  expect(await idle.send('hello')).toBe('sent')
  expect(idle.submitted).toEqual([{ text: 'hello', onlyWhenIdle: true }])
  expect(idle.closed()).toBe(1)

  const working = prepare('claude', { before: { status: 'working' } })
  expect(await working.send('hello')).toBe('queued')
  expect(working.submitted).toEqual([{ text: 'hello', onlyWhenIdle: false }])
})

test('nothing is submitted when the agent cannot take the message', async () => {
  for (const [before, text, result] of [
    [null, 'hello', 'unavailable'],
    [{ status: undefined }, 'hello', 'unavailable'],
    [{ status: 'blocked' }, 'hello', 'blocked'],
    [{ status: 'working' }, '/compact', 'working'],
    [{ threadPrefix: other }, 'hello', 'changed'],
  ] as const) {
    const agent = prepare('claude', { before })
    expect(await agent.send(text)).toBe(result)
    expect(agent.submitted).toEqual([])
  }
})

test('only Codex takes messages before its conversation is known', async () => {
  const unknown = { before: { threadPrefix: undefined } }
  expect(await prepare('codex', unknown).sendToUnknownThread('hello')).toBe('sent')
  expect(await prepare('claude', unknown).sendToUnknownThread('hello')).toBe('changed')
  expect(await prepare('agy', unknown).sendToUnknownThread('hello')).toBe('changed')
  const started = prepare('agy', { ...unknown, after: { threadPrefix: other } })
  expect(await started.sendToUnknownThread('/new')).toBe('sent')
})

test('a refusal from hc is returned and the connection is closed', async () => {
  for (const [cli, text] of [
    ['claude', 'hello'],
    ['claude', '/clear'],
    ['codex', '/clear'],
  ] as const) {
    const agent = prepare(cli, { reply: 'blocked' })
    expect(await agent.send(text)).toBe('blocked')
    expect(agent.closed()).toBe(1)
    expect(agent.events.onTitle.size).toBe(0)
  }
})

test('a command unknown to Codex is cleared from its input', async () => {
  const unknown = prepare('codex', { screen: "Unrecognized command '/hlep'\n› /hlep" })
  expect(await unknown.send('/hlep')).toBe('unknownCommand')
  expect(unknown.pressed).toEqual(['ctrl+c'])
  const known = prepare('codex', { screen: '› ' })
  expect(await known.send('/compact')).toBe('sent')
  expect(known.pressed).toEqual([])
})

test('Claude and Antigravity switch only when the terminal shows the other conversation', async () => {
  const switched = { after: { threadPrefix: other } }
  expect(await prepare('claude', switched).send('/clear')).toBe('sent')
  expect(await prepare('claude').send('/clear')).toBe('changed')
  expect(await prepare('agy', switched).send('/new')).toBe('sent')
  for (const cli of ['claude', 'agy'] as const) {
    expect(await prepare(cli, switched).send('/resume ' + other)).toBe('sent')
    expect(await prepare(cli).send('/resume ' + other)).toBe('changed')
  }
  const replaced = { after: { threadPrefix: other, address: 't2' } }
  expect(await prepare('claude', replaced).send('/resume ' + other)).toBe('changed')
})

test('a conversation that switches after hc has answered is not reported as a failure', async () => {
  const late = { before: { status: 'done' }, after: { threadPrefix: other } }
  for (const text of ['/clear', '/resume ' + other]) {
    expect(await prepare('claude', { ...late, switchedAfterMs: 2000 }).send(text)).toBe('sent')
    expect(await prepare('claude', { ...late, switchedAfterMs: 60_000 }).send(text)).toBe('changed')
  }
})

test('Codex switches as soon as the title changes, without waiting for hc', async () => {
  const shortened = other.slice(0, 20)
  const switched = {
    reply: 'none',
    newTitle: shortened + '...',
    after: { threadPrefix: shortened },
  } as const
  for (const text of ['/clear', '/resume ' + other]) {
    const agent = prepare('codex', switched)
    expect(await agent.send(text)).toBe('sent')
    expect(agent.closed()).toBe(1)
    expect(agent.events.onTitle.size).toBe(0)
  }
  expect(await prepare('codex').send('/clear')).toBe('unavailable')
  expect(await prepare('codex').send('/resume ' + other)).toBe('changed')
})

test('resuming the open conversation submits nothing', async () => {
  const agent = prepare('codex', { before: { threadPrefix: current.slice(0, 20) } })
  expect(await agent.send('/resume ' + current, current.slice(0, 20))).toBe('sent')
  expect(agent.submitted).toEqual([])
})

test('a Codex terminal locked by another app is restarted with the chosen conversation', async () => {
  const locked = prepare('codex', { screen: lockedScreen })
  expect(await locked.send('/resume ' + other)).toBe('sent')
  expect(locked.restarted).toEqual([other])
  expect(locked.submitted).toEqual([])
})

test('a second message is refused while the first is being delivered', async () => {
  const agent = prepare('claude')
  const first = agent.send('first')
  expect(await agent.send('second')).toBe('working')
  expect(await first).toBe('sent')
  expect(agent.submitted.map(({ text }) => text)).toEqual(['first'])
})

test('queued messages are sent at once in the way each CLI supports', async () => {
  const working = { before: { status: 'working' }, after: { status: 'idle' } }
  const claude = prepare('claude', working)
  expect(await claude.sendQueuedNow()).toBe(true)
  expect([claude.interrupted(), claude.pressed]).toEqual([0, ['ctrl+enter']])

  const agy = prepare('agy', working)
  expect(await agy.sendQueuedNow()).toBe(true)
  expect([agy.interrupted(), agy.pressed]).toEqual([1, ['enter']])

  const codex = prepare('codex', working)
  expect(await codex.sendQueuedNow()).toBe(false)
  expect([codex.interrupted(), codex.pressed]).toEqual([0, []])

  expect(await prepare('claude').sendQueuedNow()).toBe(false)
})

test('Antigravity presses nothing unless the interrupted conversation is ready', async () => {
  for (const failure of [
    { interrupts: false, after: { status: 'idle' } },
    { after: { status: 'working' } },
    { after: { status: 'idle', threadPrefix: other } },
  ]) {
    const agent = prepare('agy', { before: { status: 'working' }, ...failure })
    await expect(agent.sendQueuedNow()).rejects.toThrow()
    expect(agent.pressed).toEqual([])
  }
})

test('stopping clears each line that the CLI returned to its input', async () => {
  const working = { before: { status: 'working' } }
  const agent = prepare('agy', working)
  expect(await agent.stop('one\ntwo')).toEqual({ unsent: 'one\ntwo' })
  expect(agent.pressed).toEqual(['ctrl+u', 'backspace', 'ctrl+u', 'backspace'])
  expect(await prepare('agy', { ...working, interrupts: false }).stop('')).toBe('unconfirmed')
  expect(await prepare('agy').stop('')).toBe('changed')
})

test('a prompt that Claude returned to its input is cleared and handed back', async () => {
  const prompt: Message = { role: 'user', text: 'tell me\na story', timestampMs: 1 }
  const reply: Message = { role: 'assistant', text: 'once', timestampMs: 2 }
  const stop = async (screen: string, messages: Message[]) => {
    const agent = prepare('claude', { before: { status: 'working' }, screen, messages })
    return [await agent.stop(''), agent.pressed]
  }
  const returned = [{ unsent: prompt.text }, ['ctrl+c']]
  expect(await stop('❯ tell me\n  a story\n────', [prompt])).toEqual(returned)
  expect(await stop('❯ [Pasted text #3 +1 lines]\n────', [prompt])).toEqual(returned)

  const untouched = [{ unsent: '' }, []]
  expect(await stop('❯ \n────', [prompt])).toEqual(untouched)
  expect(await stop('❯ my own draft\n────', [prompt])).toEqual(untouched)
  expect(await stop('❯ tell me\n────', [prompt, reply])).toEqual(untouched)
  expect(await stop('❯ tell me\n────', [{ ...prompt, turnEndStatus: 'interrupted' }])).toEqual(
    untouched,
  )
})

test('Claude clears only the restored bare command when stopping GUI compaction', async () => {
  const stop = async (screen: string, compacting = true) => {
    const agent = prepare('claude', { before: { status: 'working' }, screen })
    expect(await agent.stop('', compacting)).toEqual({ unsent: '' })
    return agent.pressed
  }
  expect(await stop('❯ /compact  <optional custom summarization instructions>')).toEqual(['ctrl+c'])
  expect(await stop('❯ /compact')).toEqual(['ctrl+c'])
  expect(await stop('❯ /compact keep this')).toEqual([])
  expect(await stop('❯ /compact', false)).toEqual([])
  expect(await stop('❯ /compact\n❯ draft')).toEqual([])
})

function prepareTrust(cli: Provider, screens: string[], before: Partial<Found> = {}) {
  const pressed: string[] = []
  const submitted: string[] = []
  const terminal: Terminal = {
    find: async () => ({
      address: 't1',
      threadPrefix: submitted.length ? other : undefined,
      starting: false,
      selection: undefined,
      context: null,
      status: pressed.includes('enter') ? 'idle' : 'blocked',
      ...before,
    }),
    restart: async () => ({ address: 't1', resumed: true }),
    interrupt: async () => true,
    sleep: async () => {},
    readScreen: async () => {
      const moves = pressed.filter((key) => key === 'down').length
      return pressed.includes('enter') ? '❯ ' : screens[Math.min(moves, screens.length - 1)]!
    },
    readMessages: async () => [],
    pressKeys: async (_, ...keys) => {
      pressed.push(...keys)
    },
    submitText: (_, text) => {
      submitted.push(text)
      return { reply: new Promise<never>(() => {}), close: () => {} }
    },
  }
  const agent = { id: crypto.randomUUID(), cli, cwd: '/test/repo', name: 'hwcx-test' }
  return {
    trust: () => trustFolder(agent, new HistoryEvents(), terminal),
    pressed,
    submitted,
  }
}

const claudeTrust = (selected: string) =>
  [' Trust this folder?', '', selected === 'no' ? ' ❯ No, exit' : '   No, exit'].join('\n') +
  (selected === 'yes' ? '\n ❯ Yes, I trust this folder' : '\n   Yes, I trust this folder')

test('trusting a folder moves to the trusting choice before confirming it', async () => {
  const claude = prepareTrust('claude', [claudeTrust('no'), claudeTrust('yes')])
  expect(await claude.trust()).toBe(true)
  expect(claude.pressed).toEqual(['down', 'enter'])
  expect(claude.submitted).toEqual([])

  const stuck = prepareTrust('claude', [claudeTrust('no')])
  expect(await stuck.trust()).toBe(false)
  expect(stuck.pressed).not.toContain('enter')

  for (const unasked of [
    prepareTrust('claude', ['❯ ']),
    prepareTrust('claude', [claudeTrust('yes')], { threadPrefix: current }),
  ]) {
    expect(await unasked.trust()).toBe(false)
    expect(unasked.pressed).toEqual([])
  }
})

test('Antigravity starts its first conversation once the folder is trusted', async () => {
  const agy = prepareTrust('agy', [
    'Do you trust the contents of this project?\n\n> Yes, I trust this folder\n  No, exit',
  ])
  expect(await agy.trust()).toBe(true)
  expect(agy.pressed).toEqual(['enter'])
  expect(agy.submitted).toEqual(['/new'])
})

test('only a send that hc refused before typing can be retried', async () => {
  const resultOf = (error: object) => {
    const lines = [
      { jsonrpc: '2.0', id: 1, result: {} },
      { jsonrpc: '2.0', id: 2, error },
    ]
    const output = lines.map((line) => JSON.stringify(line) + '\n').join('')
    return readSendResult({ stdout: new Blob([output]).stream() })
  }
  const unavailable = { code: -32000, message: 'unavailable' }
  const hint = 'nothing was typed; check hc read t1, then retry'
  expect(await resultOf({ ...unavailable, data: { kind: 'unavailable', hint } })).toBe(
    'unavailable',
  )
  await expect(resultOf({ ...unavailable, data: { kind: 'unavailable' } })).rejects.toThrow(
    'hc send failed',
  )
})
