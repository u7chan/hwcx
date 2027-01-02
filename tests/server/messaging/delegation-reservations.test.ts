import { mkdirSync, renameSync, rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { HistoryEvents } from '../../../src/server/conversation/events'
import type { Message, readConversation } from '../../../src/server/conversation/history'
import type { PullRequest } from '../../../src/server/conversation/pull-request'
import { AgentMessages } from '../../../src/server/messaging/messages'
import { DelegationReservations } from '../../../src/server/messaging/delegation-reservations'
import { removeAgent, savedAgents, updateAgent } from '../../../src/server/projects/agents'
import { createLauncher, type LaunchDelegation } from '../../../src/server/projects/launch'
import {
  reviewPrompt,
  type DelegationResult,
  type DelegationTrigger,
} from '../../../src/shared/delegation'
import { createSandbox, submit } from '../../helpers'

const threadPrefix = '11111111-1111-4111-8111-111111111111'
const settleMs = 20

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
  await Bun.$`git -C ${dir}/sandbox remote add origin git@github.com:example/acme.git`.quiet()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const reply = (turnEndStatus?: Message['turnEndStatus']): Message => ({
  role: 'assistant',
  text: 'done',
  timestampMs: null,
  turnEndStatus,
})

const pullRequest = (number: number, headCommit = 'a', merged = false): PullRequest => ({
  number,
  headCommit,
  mergedAtMs: merged ? 1 : null,
  url: 'https://github.com/example/acme/pull/' + number,
})

const delegation: LaunchDelegation = {
  sourceAgentId: 'claude',
  message: '',
  prompt: {
    id: 'review',
    name: 'レビュー',
    text: '差分を確認',
    icon: 'search',
    acceptsMessage: true,
    sourceInstruction: '',
  },
}
const settings = {
  name: 'Codex',
  provider: 'codex',
  model: 'gpt-6-luna',
  effort: 'high',
  worktreeId: 'main',
} as const

function setup() {
  const source = {
    status: 'working' as string,
    address: 't1' as string | null,
    threadPrefix,
    completedTurns: 3,
    onlyBackgroundTasks: false,
    repliedAtMs: undefined as number | undefined,
    last: reply(),
    pullRequest: null as PullRequest | null,
  }
  const opened: string[] = []
  const child = {
    status: 'idle',
    completedTurns: 0,
    threadPrefix: undefined as string | undefined,
    messages: [] as Message[],
    scheduled: false,
    closeWarning: undefined as string | undefined,
  }
  const conversation = {
    read: undefined as (() => Awaited<ReturnType<typeof readConversation>>) | undefined,
  }
  const closing = new Set<string>()
  const closed: string[] = []
  const deliveries: string[] = []
  const sessions: (string | undefined)[] = []
  const instructions: string[] = []
  const messageToSource = { sent: [] as string[], send: async () => true }
  const outcome = {
    delegated: 'sent' as DelegationResult,
    send: async (_onConfirming?: () => void, _onInstructing?: () => void) => {},
  }
  const github = { respond: async () => {} }
  const terminal = { respond: async () => {}, open: () => {} }
  const watchers = new Set<() => Promise<void>>()
  const events = {
    changed: () => {},
    watchInBackground: (read: () => Promise<void>) => {
      watchers.add(read)
      return () => void watchers.delete(read)
    },
  }
  const create = (intervalMs?: number) =>
    new DelegationReservations(
      dir,
      events,
      createLauncher(
        dir,
        async ({ id }) => {
          terminal.open()
          opened.push(id)
          return 't2'
        },
        new HistoryEvents(),
      ),
      {
        delegate: async (_, id, prompt, _message, options) => {
          deliveries.push(id)
          instructions.push(prompt.sourceInstruction)
          sessions.push(options?.sourceSession)
          await outcome.send(options?.onConfirming, options?.onInstructing)
          return outcome.delegated
        },
        sendWhenStopped: async (_source, _session, text) => {
          if (source.threadPrefix !== threadPrefix) return 'switched'
          const terminal = {
            address: source.address!,
            threadPrefix,
            status: source.status,
            completedTurns: source.completedTurns,
            starting: false,
            selection: undefined,
            context: null,
          }
          if (source.status === 'working') return { state: 'busy', terminal }
          messageToSource.sent.push(text)
          return (await messageToSource.send()) ? { state: 'sent', terminal } : 'rejected'
        },
      },
      {
        find: async () => {
          await github.respond()
          return source.pullRequest
        },
      },
      { view: () => (child.scheduled ? { text: '予約', dueAtMs: 1 } : undefined) },
      closing,
      async ({ id }, _, address) => {
        expect(closing.has(id)).toBe(true)
        expect(address).toBe('t2')
        closed.push(id)
        return child.closeWarning ? { warning: child.closeWarning } : {}
      },
      async ({ id }) => {
        await terminal.respond()
        return id !== 'claude'
          ? {
              status: child.status,
              completedTurns: child.completedTurns,
              threadPrefix: child.threadPrefix,
              address: 't2',
              starting: false,
              selection: undefined,
              context: null,
            }
          : source.address === null
            ? undefined
            : {
                address: source.address,
                threadPrefix: source.threadPrefix,
                completedTurns: source.completedTurns,
                repliedAtMs: source.repliedAtMs,
                ...(source.onlyBackgroundTasks ? { onlyBackgroundTasks: true as const } : {}),
                starting: false,
                selection: undefined,
                context: null,
                status: source.status,
              }
      },
      async ({ id }) => {
        if (id !== 'claude')
          return {
            messages: child.messages,
            modelInfo: null,
            threadPrefix: child.threadPrefix!,
            working: false,
            blocked: false,
          }
        if (conversation.read) return conversation.read()
        return {
          messages: [source.last],
          modelInfo: null,
          threadPrefix: source.threadPrefix,
          working: source.status === 'working',
          blocked: source.status === 'blocked',
        }
      },
      settleMs,
      intervalMs,
    )
  const reservations = create()
  const change = async (changes: Partial<typeof source>) => {
    Object.assign(source, changes)
    await Promise.all([...watchers].map((read) => read()))
    await Bun.sleep(settleMs * 3)
  }
  return {
    source,
    opened,
    watchers,
    child,
    conversation,
    closed,
    closing,
    deliveries,
    sessions,
    instructions,
    messageToSource,
    outcome,
    github,
    terminal,
    create,
    reservations,
    change,
    reserve: (trigger: DelegationTrigger, sourceMessage?: string) =>
      reservations.reserve('sandbox', settings, { ...delegation, sourceMessage }, trigger),
  }
}

test('a reserved request is sent once when the work in progress completes', async () => {
  const { reservations, opened, deliveries, reserve, change } = setup()
  expect(await reserve('completed')).toBe('reserved')
  expect(await reserve('completed')).toBe('exists')
  expect(opened).toHaveLength(1)
  expect(reservations.waitingTriggers().get(opened[0]!)).toBe('completed')
  expect(reservations.delegatingAgentIds()).toEqual(new Set(['claude', opened[0]!]))
  expect(reservations.view('claude')[0]).toEqual({
    id: expect.any(String),
    recipientId: opened[0],
    promptName: 'レビュー',
    icon: 'search',
    agentName: 'Codex',
    provider: 'codex',
    model: 'gpt-6-luna',
    effort: 'high',
    trigger: 'completed',
    state: 'currentTurn',
    retryable: false,
  })
  await change({ status: 'blocked' })
  expect(deliveries).toEqual([])
  await change({ status: 'done', completedTurns: 4 })
  expect(deliveries).toEqual(opened)
  expect(reservations.waitingTriggers().size).toBe(0)
  expect(reservations.delegatingAgentIds().size).toBe(0)
  expect(reservations.view('claude')[0]).toBeUndefined()
  await change({ completedTurns: 5 })
  expect(deliveries).toHaveLength(1)
})

test('a PR reservation keeps the same recipient across a restart', async () => {
  const { opened, create, reserve, watchers, change, deliveries } = setup()
  await reserve('pullRequest')
  watchers.clear()
  const restored = create()
  restored.watchWhilePending()
  expect(restored.waitingTriggers().get(opened[0]!)).toBe('pullRequest')
  expect(deliveries).toEqual([])
  expect(restored.view('claude')[0]?.recipientId).toBe(opened[0])
  await change({ status: 'done', completedTurns: 4, pullRequest: pullRequest(2) })
  expect(opened).toHaveLength(1)
  expect(deliveries).toEqual(opened)
})

test('cancellation closes only an unused recipient', async () => {
  const { reservations, opened, child, closed, reserve, change } = setup()
  for (const state of [
    { status: 'idle', completedTurns: 0 },
    { status: 'working', completedTurns: 0 },
    { status: 'blocked', completedTurns: 0 },
    { status: 'idle', completedTurns: 1 },
  ]) {
    Object.assign(child, state)
    await reserve('completed')
    const { id } = reservations.view('claude')[0]!
    expect(reservations.cancel('claude', id)).toBe('cancelled')
    await change({})
    expect(reservations.waitingTriggers().size).toBe(0)
    expect(closed).toEqual([opened[0]!])
  }
})

test('cancellation keeps a recipient that is already in use', async () => {
  for (const [used, closeAttempts] of [
    [{ status: 'done' }, 0],
    [{ scheduled: true }, 0],
    [{ threadPrefix, messages: [reply()] }, 0],
    [{ closeWarning: 'changed' }, 1],
  ] as const) {
    const { reservations, opened, child, closed, reserve, change } = setup()
    Object.assign(child, used)
    await reserve('completed')
    reservations.cancel('claude', reservations.view('claude')[0]!.id)
    await change({})
    expect(closed).toHaveLength(closeAttempts)
    expect(savedAgents(dir).some(({ id }) => id === opened[0])).toBe(true)
  }
})

test('cancellation keeps a recipient that has delegated work itself', async () => {
  const { reservations, opened, closed, outcome, reserve, change } = setup()
  outcome.send = () => new Promise(() => {})
  await reserve('completed')
  reservations.sendNow('sandbox', settings, { ...delegation, sourceAgentId: opened[0]! })
  reservations.cancel('claude', reservations.view('claude')[0]!.id)
  await change({})
  expect(closed).toEqual([])
})

test('dismissing an undelivered request keeps its recipient', async () => {
  const { reservations, closed, outcome, reserve, change } = setup()
  outcome.delegated = 'failed'
  await reserve('completed')
  await change({ status: 'done', completedTurns: 4 })
  expect(reservations.cancel('claude', reservations.view('claude')[0]!.id)).toBe('cancelled')
  await change({})
  expect(closed).toEqual([])
})

test('a reservation cancelled while its finished work is being checked is not sent', async () => {
  for (const checked of ['github', 'terminal'] as const) {
    const current = setup()
    const { reservations, deliveries, reserve, change } = current
    await reserve('pullRequest')
    const { id } = reservations.view('claude')[0]!
    current[checked].respond = async () => {
      current[checked].respond = async () => {}
      reservations.cancel('claude', id)
    }
    await change({ status: 'done', completedTurns: 4, pullRequest: pullRequest(1) })
    expect(reservations.view('claude')).toEqual([])
    expect(deliveries).toEqual([])
  }
})

test('cancelling a reservation leaves an agent already being closed alone', async () => {
  const { reservations, opened, closing, closed, reserve, change } = setup()
  await reserve('completed')
  closing.add(opened[0]!)
  reservations.cancel('claude', reservations.view('claude')[0]!.id)
  await change({})
  expect(closed).toEqual([])
  expect(closing.has(opened[0]!)).toBe(true)
})

test('a retry after the recipient was closed permanently marks the request as undeliverable', async () => {
  const { reservations, opened, deliveries, reserve, change, outcome, create } = setup()
  outcome.delegated = 'expired'
  await reserve('completed')
  await change({ status: 'done', completedTurns: 4 })
  const [request] = reservations.view('claude')
  expect(request?.retryable).toBe(true)
  removeAgent(dir, opened[0]!)
  expect(reservations.retry('claude', request!.id, threadPrefix)).toBe('notRetryable')
  expect(create().view('claude')).toMatchObject([
    { failure: expect.stringContaining('閉じられた'), retryable: false },
  ])
  expect(deliveries).toHaveLength(1)
})

test('closing the recipient prevents delivery and does not launch a replacement', async () => {
  const { reservations, opened, deliveries, reserve, change } = setup()
  await reserve('completed')
  removeAgent(dir, opened[0]!)
  await change({ status: 'done', completedTurns: 4 })
  expect(reservations.view('claude')[0]?.failure).toContain('閉じられた')
  expect(opened).toHaveLength(1)
  expect(deliveries).toEqual([])
})

test('a request reserved while idle waits for the next work', async () => {
  const { source, reservations, deliveries, reserve, change } = setup()
  source.status = 'idle'
  await reserve('completed')
  await change({})
  expect(deliveries).toEqual([])
  expect(reservations.view('claude')[0]?.state).toBe('nextTurn')
  await change({ status: 'working' })
  expect(reservations.view('claude')[0]?.state).toBe('currentTurn')
  await change({ status: 'done', completedTurns: 4 })
  expect(deliveries).toHaveLength(1)
})

test('a message for a working source is held until the request is sent', async () => {
  const { reservations, instructions, reserve, change } = setup()
  expect(await reserve('completed', '軽微な指摘は見送って')).toBe('reserved')
  const { id, sourceMessagePreview } = reservations.view('claude')[0]!
  expect(sourceMessagePreview).toBe('軽微な指摘は見送って')
  expect(reservations.request('claude', id)?.sourceMessage).toBe('軽微な指摘は見送って')
  expect(instructions).toEqual([])
  await change({ status: 'done', completedTurns: 4 })
  expect(instructions).toEqual(['軽微な指摘は見送って'])
})

test('a message preview does not split an emoji at its end', async () => {
  const { reservations, reserve } = setup()
  const shown = 'a' + ' '.repeat(298) + '😀'
  await reserve('completed', shown + '続き')
  expect(reservations.view('claude')[0]?.sourceMessagePreview).toBe(shown)
})

test('a message for a blocked source is held as well', async () => {
  const { source, reserve } = setup()
  source.status = 'blocked'
  expect(await reserve('completed', '伝言')).toBe('reserved')
})

test('a message for an idle source is sent once before its work is awaited', async () => {
  const { source, reservations, messageToSource, instructions, deliveries, reserve, change } =
    setup()
  source.status = 'idle'
  const sending = Promise.withResolvers<boolean>()
  messageToSource.send = () => sending.promise
  expect(await reserve('completed', '/home の変更で PR を出して')).toBe('reserved')
  const { id } = reservations.view('claude')[0]!
  expect(reservations.view('claude')[0]?.state).toBe('sending')
  expect(reservations.cancel('claude', id)).toBe('sending')
  await change({ status: 'done', completedTurns: 4 })
  expect(deliveries).toEqual([])
  sending.resolve(true)
  await Bun.sleep(1)
  expect(messageToSource.sent).toEqual([' /home の変更で PR を出して'])
  expect(reservations.view('claude')[0]?.sourceMessagePreview).toBeUndefined()
  expect(reservations.unsentSourceMessage('claude', id)).toBe('')
  await change({ status: 'working' })
  await change({ status: 'done', completedTurns: 5 })
  expect(deliveries).toHaveLength(1)
  expect(instructions).toEqual([''])
})

test('work done while the recipient starts is not taken for the work of the message', async () => {
  const { source, terminal, messageToSource, deliveries, reserve, change } = setup()
  source.status = 'idle'
  terminal.open = () => void Object.assign(source, { status: 'done', completedTurns: 4 })
  await reserve('completed', '伝言')
  await Bun.sleep(1)
  expect(messageToSource.sent).toEqual(['伝言'])
  await change({})
  expect(deliveries).toEqual([])
})

test('a message is held when the source gets busy before it is sent', async () => {
  const { source, terminal, reservations, messageToSource, instructions, reserve, change } = setup()
  source.status = 'idle'
  terminal.open = () => void (source.status = 'working')
  await reserve('completed', '伝言')
  await Bun.sleep(1)
  expect(messageToSource.sent).toEqual([])
  expect(reservations.view('claude')[0]?.state).toBe('currentTurn')
  await change({ status: 'done', completedTurns: 4 })
  expect(instructions).toEqual(['伝言'])
})

test('a message rejected or meant for another conversation stops the request and is given back', async () => {
  for (const prevent of [
    ({ messageToSource }: ReturnType<typeof setup>) => {
      messageToSource.send = async () => false
    },
    ({ source, terminal }: ReturnType<typeof setup>) => {
      terminal.open = () => void (source.threadPrefix = 'other')
    },
  ]) {
    const context = setup()
    const { source, reservations, deliveries, reserve, change } = context
    source.status = 'idle'
    prevent(context)
    expect(await reserve('completed', '伝言')).toBe('reserved')
    await Bun.sleep(1)
    const { id, failure } = reservations.view('claude')[0]!
    expect(failure).toContain('依頼を送りませんでした')
    expect(reservations.unsentSourceMessage('claude', id)).toBe('伝言')
    await change({ threadPrefix, status: 'done', completedTurns: 5 })
    expect(deliveries).toEqual([])
    expect(reservations.cancel('claude', id)).toBe('cancelled')
  }
})

test('a message is neither sent again nor given back once it may have reached the source', async () => {
  const { source, messageToSource, create, reserve, reservations } = setup()
  source.status = 'idle'
  const sending = Promise.withResolvers<boolean>()
  messageToSource.send = () => sending.promise
  await reserve('completed', '伝言')
  await Bun.sleep(1)
  const { id } = reservations.view('claude')[0]!
  const restarted = create()
  expect(restarted.view('claude')[0]).toMatchObject({ retryable: false })
  expect(restarted.view('claude')[0]?.failure).toContain('会話を確認してください')
  expect(restarted.view('claude')[0]?.sourceMessagePreview).toBeUndefined()
  expect(restarted.unsentSourceMessage('claude', id)).toBe('')
  sending.reject(new Error('unknown'))
  await Bun.sleep(1)
  expect(reservations.unsentSourceMessage('claude', id)).toBe('')
})

test('a message is given back after a restart that came before it was sent', async () => {
  const { source, terminal, create, reserve } = setup()
  source.status = 'idle'
  const restarted: DelegationReservations[] = []
  terminal.open = () => void restarted.push(create())
  await reserve('completed', '伝言')
  const { id, retryable, failure } = restarted[0]!.view('claude')[0]!
  expect(failure).toContain('伝言を送る前に hwcx が再起動')
  expect(retryable).toBe(false)
  expect(restarted[0]!.unsentSourceMessage('claude', id)).toBe('伝言')
})

test('a held message being sent is neither sent again nor given back after a restart', async () => {
  const { reservations, outcome, create } = setup()
  const finish = Promise.withResolvers<void>()
  outcome.send = async (_onConfirming, onInstructing) => {
    onInstructing?.()
    await finish.promise
  }
  reservations.sendNow('sandbox', settings, { ...delegation, sourceMessage: '伝言' })
  await Bun.sleep(1)
  const restarted = create()
  const { id, retryable } = restarted.view('claude')[0]!
  expect(retryable).toBe(false)
  expect(restarted.unsentSourceMessage('claude', id)).toBe('')
  finish.resolve()
  await Bun.sleep(1)
  expect(reservations.view('claude')).toEqual([])
})

test('a message is held when work starts while GitHub is answering', async () => {
  const { source, github, reservations, messageToSource, reserve } = setup()
  source.status = 'idle'
  github.respond = async () => void (source.status = 'working')
  expect(await reserve('pullRequest', '伝言')).toBe('reserved')
  expect(reservations.view('claude')[0]?.state).toBe('currentTurn')
  await Bun.sleep(1)
  expect(messageToSource.sent).toEqual([])
})

test('a held message follows the instruction of the request', async () => {
  const { reservations, instructions } = setup()
  const prompt = { ...delegation.prompt, sourceInstruction: '回答を待つ' }
  reservations.sendNow('sandbox', settings, { ...delegation, prompt, sourceMessage: '伝言' })
  await Bun.sleep(1)
  expect(instructions[0]).toMatch(/^回答を待つ\n\n## ユーザーからの伝言.*\n\n伝言$/)
})

test('an unsent message is kept with its failed request until taken back', async () => {
  const { reservations, reserve, change } = setup()
  await reserve('completed', '伝言')
  await change({ threadPrefix: 'other' })
  await change({ threadPrefix, status: 'working' })
  expect(await reserve('completed')).toBe('reserved')
  const failed = reservations.view('claude').find(({ failure }) => failure)!
  expect(reservations.unsentSourceMessage('claude', failed.id)).toBe('伝言')
})

test('a message about to be sent is not given back when its request is dismissed', async () => {
  const { reservations, outcome } = setup()
  const finish = Promise.withResolvers<void>()
  outcome.send = async (onConfirming) => {
    onConfirming?.()
    await finish.promise
  }
  reservations.sendNow('sandbox', settings, { ...delegation, sourceMessage: '伝言' })
  await Bun.sleep(1)
  const { id, state } = reservations.view('claude')[0]!
  expect(state).toBe('confirming')
  expect(reservations.unsentSourceMessage('claude', id)).toBe('')
  finish.resolve()
  await Bun.sleep(1)
})

const leavingBackgroundTasks = (repliedAtMs: number) => ({
  status: 'done',
  onlyBackgroundTasks: true,
  repliedAtMs,
})

test('work that leaves only background tasks counts as finished before its turn is counted', async () => {
  const { deliveries, reserve, change } = setup()
  await reserve('completed')
  await change(leavingBackgroundTasks(1))
  expect(deliveries).toHaveLength(1)
})

test('background tasks ending without a new reply do not finish the next work', async () => {
  const { source, reservations, deliveries, reserve, change } = setup()
  Object.assign(source, leavingBackgroundTasks(1))
  await reserve('completed')
  await change({})
  await change({ onlyBackgroundTasks: false, completedTurns: 4 })
  expect(deliveries).toEqual([])
  expect(reservations.view('claude')[0]?.state).toBe('nextTurn')
  await change({ completedTurns: 5, repliedAtMs: 2 })
  expect(deliveries).toHaveLength(1)
})

test('a new reply finishes the next work even when it was never seen working', async () => {
  for (const next of [
    leavingBackgroundTasks(2),
    { onlyBackgroundTasks: false, completedTurns: 4 },
  ]) {
    const { source, deliveries, reserve, change, reservations } = setup()
    Object.assign(source, leavingBackgroundTasks(1))
    await reserve('completed')
    await change({ ...next, repliedAtMs: 2 })
    expect(deliveries).toHaveLength(1)
    expect(reservations.view('claude')).toEqual([])
  }
})

test('a reply without a pull request is not checked again when its background tasks end', async () => {
  const { reservations, deliveries, reserve, change } = setup()
  await reserve('pullRequest')
  await change(leavingBackgroundTasks(1))
  await change({ onlyBackgroundTasks: false, completedTurns: 4, pullRequest: pullRequest(2) })
  expect(deliveries).toEqual([])
  expect(reservations.view('claude')[0]?.state).toBe('newPullRequest')
  await change({ completedTurns: 5, repliedAtMs: 2 })
  expect(deliveries).toHaveLength(1)
})

test('work that resumes right after completing is not treated as finished', async () => {
  const { source, deliveries, reserve, change } = setup()
  await reserve('completed')
  source.last = { ...reply(), role: 'compaction' }
  await change({ status: 'done', completedTurns: 4 })
  expect(deliveries).toEqual([])
  await change({ status: 'working', last: reply() })
  await change({ status: 'done', completedTurns: 5 })
  expect(deliveries).toHaveLength(1)
})

test('a request waiting for a pull request ignores the known one until it gets new commits', async () => {
  for (const next of [pullRequest(1, 'b'), pullRequest(2)]) {
    const { source, reservations, deliveries, reserve, change } = setup()
    source.pullRequest = pullRequest(1)
    await reserve('pullRequest')
    await change({ status: 'done', completedTurns: 4 })
    expect(reservations.view('claude')[0]?.state).toBe('newPullRequest')
    await change({ completedTurns: 5, pullRequest: pullRequest(3, 'c', true) })
    expect(deliveries).toEqual([])
    await change({ completedTurns: 6, pullRequest: next })
    expect(deliveries).toHaveLength(1)
  }
})

test('a request still waiting for a new pull request can be sent right away, only once', async () => {
  const { source, opened, reservations, deliveries, sessions, change } = setup()
  source.pullRequest = pullRequest(1)
  const reserved = { ...delegation, sourceSession: 'current' }
  await reservations.reserve('sandbox', settings, reserved, 'pullRequest')
  const { id } = reservations.view('claude')[0]!
  expect(reservations.retry('claude', id, 'current')).toBe('notRetryable')
  await change({ status: 'done', completedTurns: 4 })
  expect(reservations.view('claude')).toMatchObject([{ state: 'newPullRequest', retryable: true }])
  const completing = change({ completedTurns: 5, pullRequest: pullRequest(2) })
  await Bun.sleep(1)
  expect(reservations.retry('claude', id, 'current')).toBe('accepted')
  await completing
  expect(deliveries).toEqual(opened)
  expect(sessions).toEqual(['current'])
  expect(reservations.view('claude')).toEqual([])
})

test('a waiting request is not sent right away from another conversation', async () => {
  const { reservations, deliveries, change } = setup()
  const reserved = { ...delegation, sourceSession: 'before' }
  await reservations.reserve('sandbox', settings, reserved, 'pullRequest')
  await change({ status: 'done', completedTurns: 4 })
  const { id } = reservations.view('claude')[0]!
  expect(reservations.retry('claude', id, 'after')).toBe('sourceSwitched')
  expect(reservations.view('claude')).toMatchObject([
    { failure: expect.stringContaining('会話が切り替わった'), retryable: false },
  ])
  expect(reservations.retry('claude', id, 'after')).toBe('notRetryable')
  await change({ completedTurns: 5, pullRequest: pullRequest(2) })
  expect(deliveries).toEqual([])
})

test('waiting for a pull request needs a GitHub repository', async () => {
  await Bun.$`git -C ${dir}/sandbox remote set-url origin git@example.com:acme.git`.quiet()
  const { reserve } = setup()
  expect(await reserve('pullRequest')).toBe('notGitHub')
  expect(await reserve('completed')).toBe('reserved')
})

test('interrupted work and a switched conversation stop the request and allow a new one', async () => {
  for (const [change, reason] of [
    [{ last: reply('interrupted'), status: 'idle', completedTurns: 4 }, '中断かエラー'],
    [{ last: reply('failed'), status: 'done', completedTurns: 4 }, '中断かエラー'],
    [{ status: 'error', completedTurns: 4 }, '中断かエラー'],
    [{ threadPrefix: 'another' }, '会話が切り替わった'],
    [{ address: null }, '端末が終了した'],
    [{ address: 't2', status: 'idle', completedTurns: 0 }, '端末が終了した'],
  ] as const) {
    const reserved = setup()
    await reserved.reserve('completed')
    await reserved.change(change)
    Object.assign(reserved.source, { address: 't1' })
    expect(reserved.deliveries).toEqual([])
    expect(reserved.reservations.view('claude')[0]?.failure).toContain(reason)
    expect(await reserved.reserve('completed')).toBe('reserved')
    expect(reserved.reservations.view('claude')).toHaveLength(1)
    const { id } = reserved.reservations.view('claude')[0]!
    expect(reserved.reservations.cancel('codex', id)).toBe('missing')
    expect(reserved.reservations.cancel('claude', id)).toBe('cancelled')
    expect(reserved.reservations.cancel('claude', id)).toBe('missing')
  }
})

test('a request that was not delivered keeps the reason', async () => {
  const { reservations, outcome, reserve, change } = setup()
  outcome.delegated = 'failed'
  await reserve('completed')
  await change({ status: 'done', completedTurns: 4 })
  expect(reservations.view('claude')[0]?.failure).toContain('送信を確認できませんでした')
})

test('the outcome of a finished turn is known only while its reservation decides', async () => {
  for (const [delegated, outcome] of [
    ['sent', 'sent'],
    ['sentWithoutSourceInstruction', 'sent'],
    ['failed', 'undelivered'],
  ] as const) {
    const { reservations, opened, outcome: result, reserve, change } = setup()
    result.delegated = delegated
    expect(reservations.outcomeOfFinishedTurn('claude')).toBeUndefined()
    await reserve('completed')
    const finished = reservations.outcomeOfFinishedTurn('claude')
    await change({ status: 'done', completedTurns: 4 })
    expect(await finished).toEqual(outcome === 'sent' ? outcome : { undeliveredTo: opened[0] })
    expect(reservations.outcomeOfFinishedTurn('claude')).toBeUndefined()
    rmSync(dir + '/delegation-reservations.json')
  }
})

test('a finished turn without a pull request or with a cancelled reservation sends nothing', async () => {
  const { reservations, reserve, change } = setup()
  await reserve('pullRequest')
  const withoutPullRequest = reservations.outcomeOfFinishedTurn('claude')
  await change({ status: 'done', completedTurns: 4 })
  expect(await withoutPullRequest).toBe('notSent')
  expect(await reservations.outcomeOfFinishedTurn('claude')).toBe('notSent')
  await change({ status: 'working' })
  const cancelled = reservations.outcomeOfFinishedTurn('claude')
  reservations.cancel('claude', reservations.view('claude')[0]!.id)
  expect(await cancelled).toBe('notSent')
})

test('a turn too short to be seen working is held until its reservation decides', async () => {
  const { source, reservations, deliveries, reserve, change } = setup()
  source.status = 'done'
  await reserve('completed')
  expect(await reservations.outcomeOfFinishedTurn('claude')).toBe('notSent')
  source.completedTurns = 4
  const finished = reservations.outcomeOfFinishedTurn('claude')
  await Bun.sleep(1)
  expect(reservations.view('claude')[0]?.state).toBe('nextTurn')
  await change({})
  expect(await finished).toBe('sent')
  expect(deliveries).toHaveLength(1)
})

test('a finished turn stays held when its completed turns cannot be read', async () => {
  for (const [completedTurns, expected] of [
    [3, 'notSent'],
    [4, 'sent'],
  ] as const) {
    const { source, reservations, terminal, reserve, change } = setup()
    source.status = 'done'
    await reserve('completed')
    source.completedTurns = completedTurns
    terminal.respond = async () => {
      throw new Error('hc failed')
    }
    let settled = false
    const finished = reservations.outcomeOfFinishedTurn('claude')!.finally(() => (settled = true))
    await Bun.sleep(settleMs * 2)
    expect(settled).toBe(false)
    terminal.respond = async () => {}
    await change({})
    expect(await finished).toBe(expected)
    rmSync(dir + '/delegation-reservations.json', { force: true })
  }
})

test('a finished turn is reported as undelivered as soon as its recipient needs a confirmation', async () => {
  const { reservations, opened, outcome, reserve, change } = setup()
  const confirmed = Promise.withResolvers<void>()
  outcome.send = async (onConfirming) => {
    onConfirming!()
    await confirmed.promise
  }
  await reserve('completed')
  const finished = reservations.outcomeOfFinishedTurn('claude')
  await change({ status: 'done', completedTurns: 4 })
  expect(await finished).toEqual({ undeliveredTo: opened[0] })
  confirmed.resolve()
})

test('a reservation survives a restart but is never sent twice', async () => {
  const { create, deliveries, outcome, reservations, reserve, change } = setup()
  let finish = () => {}
  outcome.send = () => new Promise((resolve) => (finish = resolve))
  await reserve('completed')
  expect(create().view('claude')[0]?.state).toBe('currentTurn')
  await change({ status: 'done', completedTurns: 4 })
  expect(reservations.view('claude')[0]).toMatchObject({ state: 'sending' })
  expect(reservations.view('claude')[0]).not.toHaveProperty('failure')
  expect(reservations.cancel('claude', reservations.view('claude')[0]!.id)).toBe('sending')
  const restarted = create()
  restarted.watchWhilePending()
  await change({ completedTurns: 5 })
  expect(deliveries).toHaveLength(1)
  expect(restarted.view('claude')[0]?.failure).toContain('再起動')
  finish()
})

test('requests sent now run in the background next to a reservation and keep only failures', async () => {
  const { create, deliveries, outcome, reservations, reserve } = setup()
  const finishing: (() => void)[] = []
  outcome.send = () => new Promise((resolve) => finishing.push(resolve))
  await reserve('completed')
  reservations.sendNow('sandbox', settings, delegation)
  reservations.sendNow('sandbox', settings, delegation)
  await Bun.sleep(1)
  expect(deliveries).toHaveLength(2)
  const states = () => reservations.view('claude').map(({ state }) => state)
  expect(states()).toEqual(['currentTurn', 'sending', 'sending'])
  expect(create().view('claude')[1]?.failure).toContain('再起動')
  finishing[0]!()
  await Bun.sleep(1)
  expect(states()).toEqual(['currentTurn', 'sending'])
  outcome.delegated = 'expired'
  finishing[1]!()
  await Bun.sleep(1)
  const [reservation, failed] = reservations.view('claude')
  expect(reservation?.state).toBe('currentTurn')
  expect(failed?.failure).toContain('分以内に済まなかった')
  expect(reservations.cancel('claude', failed!.id)).toBe('cancelled')
  expect(reservations.view('claude')).toEqual([reservation!])
})

test('a request waiting for a confirmation shows it until the final result is known', async () => {
  for (const [delegated, reason] of [
    ['sent', undefined],
    ['expired', '分以内に済まなかった'],
    ['sourceSwitched', '会話が切り替わった'],
  ] as const) {
    const { create, outcome, reservations } = setup()
    const confirmed = Promise.withResolvers<void>()
    outcome.delegated = delegated
    outcome.send = async (onConfirming) => {
      onConfirming!()
      await confirmed.promise
    }
    reservations.sendNow('sandbox', settings, delegation)
    await Bun.sleep(1)
    expect(reservations.view('claude')).toMatchObject([{ state: 'confirming' }])
    expect(reservations.view('claude')[0]).not.toHaveProperty('failure')
    expect(create().view('claude')[0]?.failure).toContain('再起動')
    confirmed.resolve()
    await Bun.sleep(1)
    expect(reservations.view('claude').map(({ failure }) => failure)).toEqual(
      reason ? [expect.stringContaining(reason)] : [],
    )
    expect(create().view('claude')).toHaveLength(reason ? 1 : 0)
    rmSync(dir + '/delegation-reservations.json')
  }
})

test('both agents count as delegating until an immediate or reserved request is finished', async () => {
  for (const delegated of ['sent', 'expired'] as const) {
    for (const sendRequest of ['now', 'reserved'] as const) {
      const { outcome, reservations, opened, reserve, change } = setup()
      const confirming = Promise.withResolvers<void>()
      const finished = Promise.withResolvers<void>()
      outcome.delegated = delegated
      outcome.send = async (onConfirming) => {
        await confirming.promise
        onConfirming!()
        await finished.promise
      }
      if (sendRequest === 'now') reservations.sendNow('sandbox', settings, delegation)
      else {
        await reserve('completed')
        await change({ status: 'done', completedTurns: 4 })
      }
      await Bun.sleep(1)
      const bothAgents = new Set(['claude', opened[0]!])
      expect(reservations.view('claude')).toMatchObject([{ state: 'sending' }])
      expect(reservations.delegatingAgentIds()).toEqual(bothAgents)
      confirming.resolve()
      await Bun.sleep(1)
      expect(reservations.view('claude')).toMatchObject([{ state: 'confirming' }])
      expect(reservations.delegatingAgentIds()).toEqual(bothAgents)
      finished.resolve()
      await Bun.sleep(1)
      expect(reservations.delegatingAgentIds().size).toBe(0)
      rmSync(dir + '/delegation-reservations.json')
    }
  }
})

test('an undelivered request is sent again only on demand, from the current conversation', async () => {
  const { create, deliveries, sessions, outcome, reservations } = setup()
  outcome.send = () => new Promise(() => {})
  reservations.sendNow('sandbox', settings, { ...delegation, sourceSession: 'before' })
  const { id } = reservations.view('claude')[0]!
  expect(reservations.retry('claude', id, 'after')).toBe('sending')

  await Bun.sleep(1)
  const restarted = create()
  const interrupted = restarted.view('claude')
  expect(interrupted).toMatchObject([{ retryable: true }])
  expect(restarted.retry('codex', id, 'after')).toBe('missing')
  mkdirSync(dir + '/delegation-reservations.json.tmp')
  expect(() => restarted.retry('claude', id, 'after')).toThrow()
  rmSync(dir + '/delegation-reservations.json.tmp', { recursive: true })
  expect(restarted.view('claude')).toEqual(interrupted)
  expect(deliveries).toHaveLength(1)

  const finished = Promise.withResolvers<void>()
  outcome.send = () => finished.promise
  expect(restarted.retry('claude', id, 'after')).toBe('accepted')
  expect(restarted.retry('claude', id, 'after')).toBe('sending')
  expect(restarted.view('claude')).toMatchObject([{ id, state: 'sending' }])
  expect(create().view('claude')).toMatchObject([{ id, retryable: true }])
  finished.resolve()
  await Bun.sleep(1)
  expect(restarted.view('claude')).toEqual([])
  expect(sessions).toEqual(['before', 'after'])
})

test('a request that was delivered or never started cannot be sent again', async () => {
  const { source, deliveries, outcome, reservations, reserve, change } = setup()
  outcome.delegated = 'sentWithoutSourceInstruction'
  reservations.sendNow('sandbox', settings, delegation)
  await Bun.sleep(1)
  await reserve('completed')
  await change({ address: null })
  source.address = 't1'
  const failed = reservations.view('claude')
  expect(failed.map(({ retryable }) => retryable)).toEqual([false, false])
  for (const { id } of failed)
    expect(reservations.retry('claude', id, threadPrefix)).toBe('notRetryable')
  expect(deliveries).toHaveLength(1)
})

test('a request that could not be saved is neither accepted nor left behind', async () => {
  const { reservations, deliveries, reserve } = setup()
  mkdirSync(dir + '/delegation-reservations.json')
  expect(() => reservations.sendNow('sandbox', settings, delegation)).toThrow()
  await expect(reserve('completed')).rejects.toThrow()
  expect(reservations.view('claude')).toEqual([])
  expect(deliveries).toEqual([])
})

test('a reservation stays pending, as it is on disk, until its next state can be saved', async () => {
  const blockSaving = () => mkdirSync(dir + '/delegation-reservations.json.tmp')
  const allowSaving = () => rmSync(dir + '/delegation-reservations.json.tmp', { recursive: true })
  for (const [change, count, failure] of [
    [{ status: 'done', completedTurns: 4 }, 1, undefined],
    [{ address: null }, 0, '端末が終了した'],
  ] as const) {
    const { create, deliveries, reservations, reserve, change: update } = setup()
    await reserve('completed')
    const pending = reservations.view('claude')
    blockSaving()
    await update(change)
    expect(deliveries).toEqual([])
    expect(reservations.view('claude')).toEqual(pending)
    expect(() => reservations.cancel('claude', pending[0]!.id)).toThrow()
    expect(reservations.view('claude')).toEqual(pending)
    expect(create().view('claude')).toEqual(pending)
    allowSaving()
    await update({})
    expect(deliveries).toHaveLength(count)
    for (const current of [reservations, create()])
      expect(current.view('claude').map((item) => item.failure)).toEqual(
        failure ? [expect.stringContaining(failure)] : [],
      )
    rmSync(dir + '/delegation-reservations.json')
  }
})

test('requests on display stay as they are when a new one or a dismissal cannot be saved', async () => {
  const { source, create, outcome, reservations, reserve, change } = setup()
  await reserve('completed')
  await change({ address: null })
  source.address = 't1'
  outcome.delegated = 'failed'
  reservations.sendNow('sandbox', settings, delegation)
  await Bun.sleep(1)
  const shown = reservations.view('claude')
  expect(shown.map(({ failure }) => !!failure)).toEqual([true, true])
  mkdirSync(dir + '/delegation-reservations.json.tmp')
  await expect(reserve('completed')).rejects.toThrow()
  expect(() => reservations.sendNow('sandbox', settings, delegation)).toThrow()
  expect(() => reservations.cancel('claude', shown[0]!.id)).toThrow()
  for (const current of [reservations, create()]) expect(current.view('claude')).toEqual(shown)
  rmSync(dir + '/delegation-reservations.json.tmp', { recursive: true })
  expect(await reserve('completed')).toBe('reserved')
  expect(reservations.view('claude').map(({ failure }) => !!failure)).toEqual([true, false])
})

test('turns are counted again when an idle source terminal restarts', async () => {
  const { source, deliveries, reserve, change } = setup()
  source.status = 'idle'
  await reserve('completed')
  await change({ address: null })
  await change({ address: 't2', completedTurns: 0 })
  expect(deliveries).toEqual([])
  await change({ status: 'done', completedTurns: 1 })
  expect(deliveries).toHaveLength(1)
})

test('work that resumes while GitHub is answering is not treated as finished', async () => {
  const { source, github, reservations, deliveries, reserve, change } = setup()
  await reserve('pullRequest')
  source.pullRequest = pullRequest(1)
  github.respond = async () => {
    github.respond = async () => {}
    Object.assign(source, { status: 'working' })
  }
  await change({ status: 'done', completedTurns: 4 })
  expect(deliveries).toEqual([])
  expect(reservations.view('claude')[0]?.state).toBe('currentTurn')
  await change({ status: 'done', completedTurns: 5 })
  expect(deliveries).toHaveLength(1)
})

test('work that changes while GitHub is answering is judged again before sending', async () => {
  for (const [before, after, reason] of [
    [{}, { threadPrefix: 'another' }, '会話が切り替わった'],
    [{}, { completedTurns: 5, last: reply('interrupted') }, '中断かエラー'],
    [leavingBackgroundTasks(1), { repliedAtMs: 2, last: reply('interrupted') }, '中断かエラー'],
  ] as const) {
    const { source, github, reservations, deliveries, reserve, change } = setup()
    await reserve('pullRequest')
    github.respond = async () => {
      github.respond = async () => {}
      Object.assign(source, after)
    }
    await change({
      status: 'done',
      completedTurns: 4,
      pullRequest: pullRequest(1),
      ...before,
    })
    await change({})
    expect(deliveries).toEqual([])
    expect(reservations.view('claude')[0]?.failure).toContain(reason)
    rmSync(dir + '/delegation-reservations.json')
  }
})

test('finished work whose conversation cannot be read stops the request', async () => {
  for (const read of [
    () => null,
    () => {
      throw new Error('history failed')
    },
  ]) {
    const { conversation, reservations, deliveries, reserve, change } = setup()
    conversation.read = read
    await reserve('completed')
    await change({ status: 'done', completedTurns: 4 })
    expect(deliveries).toEqual([])
    expect(reservations.view('claude')[0]?.failure).toContain('確認できなかった')
    rmSync(dir + '/delegation-reservations.json')
  }
})

test('a request waits while the conversation is blocked or belongs to another session', async () => {
  for (const unsettled of [{ blocked: true }, { threadPrefix: 'another' }]) {
    const { conversation, deliveries, reserve, change } = setup()
    conversation.read = () => ({
      messages: [reply()],
      modelInfo: null,
      threadPrefix,
      working: false,
      blocked: false,
      ...unsettled,
    })
    await reserve('completed')
    await change({ status: 'done', completedTurns: 4 })
    expect(deliveries).toEqual([])
    conversation.read = undefined
    await change({})
    expect(deliveries).toHaveLength(1)
  }
})

test('a reservation waits while its source agent is paused', async () => {
  const { reservations, reserve, change } = setup()
  await reserve('completed')
  updateAgent(dir, 'claude', { paused: true })
  await change({ address: null })
  expect(reservations.view('claude')).toMatchObject([{ state: 'currentTurn' }])
  expect(reservations.view('claude')[0]).not.toHaveProperty('failure')
})

test('only one of two simultaneous reservations is accepted', async () => {
  const { opened, reserve } = setup()
  const results = await Promise.all([reserve('completed'), reserve('completed')])
  expect(results.toSorted()).toEqual(['exists', 'reserved'])
  expect(opened).toHaveLength(1)
})

test('a reservation is refused when its source changes while GitHub is answering', async () => {
  for (const changed of [{ address: 't2' }, { threadPrefix: 'another' }]) {
    const { source, github, reservations, reserve } = setup()
    github.respond = async () => void Object.assign(source, changed)
    expect(await reserve('pullRequest')).toBe('changed')
    expect(reservations.view('claude')).toEqual([])
  }
})

test('a reservation is not left behind when its recipient cannot be added', async () => {
  const { reservations, reserve } = setup()
  mkdirSync(dir + '/agents.json.tmp')
  await expect(reserve('completed')).rejects.toThrow()
  expect(reservations.view('claude')).toEqual([])
})

test('a request is not sent to an agent that did not start', async () => {
  const { terminal, reservations, deliveries } = setup()
  terminal.open = () => {
    throw new Error('open failed')
  }
  reservations.sendNow('sandbox', settings, delegation)
  await Bun.sleep(settleMs)
  expect(deliveries).toEqual([])
  expect(reservations.view('claude')).toMatchObject([{ retryable: true }])
})

test('a request being sent or confirmed is neither sent again nor replaced', async () => {
  const { reservations, deliveries, outcome, reserve, change } = setup()
  const confirming = Promise.withResolvers<void>()
  const confirmed = Promise.withResolvers<void>()
  outcome.delegated = 'sourceSwitched'
  outcome.send = async (onConfirming) => {
    await confirming.promise
    onConfirming!()
    await confirmed.promise
  }
  await reserve('completed')
  await change({ status: 'done', completedTurns: 4 })
  const { id } = reservations.view('claude')[0]!
  expect(await reserve('completed')).toBe('exists')
  confirming.resolve()
  await Bun.sleep(1)
  expect(reservations.view('claude')).toMatchObject([{ id, state: 'confirming' }])
  expect(reservations.retry('claude', id, threadPrefix)).toBe('sending')
  expect(await reserve('completed')).toBe('reserved')
  expect(reservations.view('claude')).toMatchObject([{ id, state: 'confirming' }, {}])
  confirmed.resolve()
  await Bun.sleep(1)
  expect(reservations.view('claude')[0]).toMatchObject({ id, retryable: true })
  expect(deliveries).toHaveLength(1)
})

test('a pull request created while reserving is not mistaken for a known one', async () => {
  for (const [before, after] of [
    [{}, { status: 'done', completedTurns: 4 }],
    [{ repliedAtMs: 1 }, leavingBackgroundTasks(2)],
    [leavingBackgroundTasks(1), leavingBackgroundTasks(2)],
  ]) {
    const { source, github, reservations, reserve } = setup()
    Object.assign(source, before)
    github.respond = async () => {
      Object.assign(source, after, { pullRequest: pullRequest(1) })
    }
    expect(await reserve('pullRequest')).toBe('changed')
    expect(reservations.view('claude')[0]).toBeUndefined()
  }
})

test('background tasks left running do not prevent a pull request reservation', async () => {
  const { source, reserve } = setup()
  Object.assign(source, leavingBackgroundTasks(1), { pullRequest: pullRequest(1) })
  expect(await reserve('pullRequest')).toBe('reserved')
})

test('a completion without an event is found by the periodic check', async () => {
  const { source, create, deliveries } = setup()
  const reservations = create(settleMs)
  await reservations.reserve('sandbox', settings, delegation, 'completed')
  Object.assign(source, { status: 'done', completedTurns: 4 })
  await Bun.sleep(settleMs * 5)
  expect(deliveries).toHaveLength(1)
})

test('a reservation waits while the source folder is unavailable', async () => {
  const { reservations, deliveries, reserve, change } = setup()
  await reserve('completed')
  renameSync(dir + '/sandbox', dir + '/moved')
  await change({ status: 'done', completedTurns: 4 })
  expect(reservations.view('claude')[0]).toBeDefined()
  renameSync(dir + '/moved', dir + '/sandbox')
  await change({})
  expect(deliveries).toHaveLength(1)
})

test('a reservation is dropped with its source agent', async () => {
  const { reservations, deliveries, reserve, change } = setup()
  await reserve('completed')
  removeAgent(dir, 'claude')
  await change({ status: 'done', completedTurns: 4 })
  expect(deliveries).toEqual([])
  expect(reservations.view('claude')[0]).toBeUndefined()
})

test('a closing or closed source can neither send, reserve nor retry a request', async () => {
  const { reservations, closing, opened, deliveries, outcome, github, reserve } = setup()
  outcome.delegated = 'failed'
  reservations.sendNow('sandbox', settings, delegation)
  await Bun.sleep(1)
  const failed = reservations.view('claude')
  const expectRefused = () => {
    expect(reservations.sendNow('sandbox', settings, delegation)).toBe('sourceClosed')
    expect(reservations.retry('claude', failed[0]!.id, threadPrefix)).toBe('sourceClosed')
    expect(reservations.view('claude')).toEqual(failed)
    expect(opened).toHaveLength(1)
    expect(deliveries).toHaveLength(1)
  }
  github.respond = async () => void closing.add('claude')
  expect(await reserve('pullRequest')).toBe('sourceClosed')
  expectRefused()
  closing.clear()
  github.respond = async () => removeAgent(dir, 'claude')
  expect(await reserve('pullRequest')).toBe('sourceClosed')
  expectRefused()
})

test('the API refuses to delegate from an agent while it is being closed', async () => {
  const messages = new AgentMessages(dir, new HistoryEvents())
  messages.currentSession = async () => threadPrefix
  const closeStarted = Promise.withResolvers<void>()
  const terminalClosed = Promise.withResolvers<void>()
  const opened: string[] = []
  const app = createApi(dir, {
    messages,
    open: async ({ id }) => {
      opened.push(id)
      return 't1'
    },
    close: async () => {
      closeStarted.resolve()
      await terminalClosed.promise
      return {}
    },
    getAgentStatuses: async () => ({ claude: { state: 'done' } }),
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const post = (path: string, body: object) =>
    app.request(path, {
      method: 'POST',
      headers: { cookie, origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const closing = post('/agents/claude/close', { keepIfActive: true })
  await closeStarted.promise
  const delegated = await post('/projects/sandbox/agents', {
    provider: 'codex',
    name: 'Codex',
    worktreeId: 'main',
    delegation: { sourceAgentId: 'claude', promptId: 'review', message: '', sourceMessage: '' },
  })
  expect(delegated.status).toBe(409)
  terminalClosed.resolve()
  expect((await closing).status).toBe(200)
  expect(opened).toEqual([])
  expect(await Bun.file(dir + '/delegation-reservations.json').exists()).toBe(false)
  expect(savedAgents(dir).map(({ id }) => id)).not.toContain('claude')
})

test('the API reserves a request and starts an agent and takes it back', async () => {
  const { reservations, outcome, sessions } = setup()
  const messages = new AgentMessages(dir, new HistoryEvents())
  messages.currentSession = async () => threadPrefix
  const app = createApi(dir, { reservations, messages, open: async () => 't1' })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const headers = { cookie, origin: 'http://localhost', 'Content-Type': 'application/json' }
  const reserve = (trigger?: string, worktreeId = 'main', sourceMessage = '伝言') =>
    app.request('/projects/sandbox/agents', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        provider: 'codex',
        name: 'Codex',
        worktreeId,
        delegation: {
          sourceAgentId: 'claude',
          promptId: 'review',
          message: '補足',
          sourceMessage,
          trigger,
        },
      }),
    })
  const requestsFile = dir + '/delegation-reservations.json'
  mkdirSync(requestsFile)
  expect((await reserve(undefined)).status).toBe(503)
  rmSync(requestsFile, { recursive: true })
  expect((await reserve('unknown')).status).toBe(400)
  expect((await reserve('completed', 'new')).status).toBe(400)
  for (const command of ['/new', '!ls', 'a'.repeat(10_001)])
    expect((await reserve('completed', 'main', command)).status).toBe(400)
  expect(await (await reserve('completed')).json()).toEqual({ accepted: true })
  expect((await reserve('completed')).status).toBe(409)
  expect(await Bun.file(dir + '/agents.json').json()).toHaveLength(4)
  const { id } = reservations.view('claude')[0]!
  const read = (agentId: string) =>
    app.request(`/conversation/delegation-reservation?agentId=${agentId}&id=${id}`, { headers })
  expect(await (await read('claude')).json()).toEqual({
    text: reviewPrompt.text,
    message: '補足',
    sourceInstruction: reviewPrompt.sourceInstruction,
    sourceMessage: '伝言',
  })
  expect((await read('codex')).status).toBe(404)
  const cancel = () =>
    app.request('/conversation/delegation-reservation?agentId=claude&id=' + id, {
      method: 'DELETE',
      headers,
    })
  mkdirSync(requestsFile + '.tmp')
  expect((await cancel()).status).toBe(503)
  rmSync(requestsFile + '.tmp', { recursive: true })
  expect(await (await cancel()).json()).toEqual({ sourceMessage: '伝言' })
  expect((await cancel()).status).toBe(404)
  expect(await Bun.file(dir + '/agents.json').json()).toHaveLength(3)
  const retry = (id: string) =>
    app.request('/conversation/delegation-reservation/retry?agentId=claude&id=' + id, {
      method: 'POST',
      headers,
    })
  expect((await retry(id)).status).toBe(404)
  outcome.delegated = 'failed'
  expect((await reserve()).status).toBe(201)
  await Bun.sleep(1)
  const undelivered = reservations.view('claude')[0]!
  outcome.delegated = 'sent'
  expect((await retry(undelivered.id)).status).toBe(200)
  await Bun.sleep(1)
  expect(reservations.view('claude')).toEqual([])
  expect(sessions).toEqual([threadPrefix, threadPrefix])
})
