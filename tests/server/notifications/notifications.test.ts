import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { WebPushError } from 'web-push'
import { createApi } from '../../../src/server/api'
import { HistoryEvents } from '../../../src/server/conversation/events'
import type { Message } from '../../../src/server/conversation/history'
import { PullRequests, type PullRequest } from '../../../src/server/conversation/pull-request'
import type { DelegationReservations } from '../../../src/server/messaging/delegation-reservations'
import { Exchanges } from '../../../src/server/messaging/exchanges'
import { Notifier } from '../../../src/server/notifications/notifier'
import { activeSubscriptions } from '../../../src/server/notifications/subscriptions'
import type { NotificationKind, PushMessage, PushTarget } from '../../../src/shared/notifications'
import type { Agent, AgentStatuses } from '../../../src/shared/project'
import { createSandbox, submit } from '../../helpers'

let dir: string
let stop: () => void
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => {
  stop()
  rmSync(dir, { recursive: true, force: true })
})

const headersFor = (cookie: string) => ({ cookie, 'Content-Type': 'application/json' })

function target(name: string): PushTarget {
  return {
    endpoint: 'https://push.example/' + name,
    keys: {
      p256dh: Buffer.alloc(65, 4).toString('base64url'),
      auth: Buffer.alloc(16, 1).toString('base64url'),
    },
  }
}

const pullRequest = (number: number, headCommit = 'a', merged = false): PullRequest => ({
  number,
  headCommit,
  mergedAtMs: merged ? 1 : null,
  url: 'https://github.com/example/acme/pull/' + number,
})

function setup(pullRequests?: PullRequests, messages: Message[] = []) {
  let found: PullRequest | null | Error = null
  let lookup: Promise<void> | undefined
  let nextStatusRead: Promise<void> | undefined
  let statuses: AgentStatuses = {}
  let checked = Promise.withResolvers<void>()
  let watchers = 0
  let watcher: ReturnType<typeof startWatcher> | undefined
  function startWatcher() {
    watchers++
    return Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
  }
  const events = new HistoryEvents(() => (watcher = startWatcher()))
  const sent: { device: string; message: PushMessage }[] = []
  let failure: unknown
  const exchanges = new Exchanges(dir)
  let reservedRequest: ReturnType<DelegationReservations['outcomeOfFinishedTurn']>
  const notifier = new Notifier(
    dir,
    events,
    exchanges,
    pullRequests ?? {
      findOnBranch: async () => {
        await lookup
        if (found instanceof Error) throw found
        return found
      },
      findMentioned: async () => null,
    },
    { outcomeOfFinishedTurn: () => reservedRequest },
    async () => ({ messages, modelInfo: null, threadPrefix: '', working: false, blocked: false }),
    async () => {
      const read = statuses
      const held = nextStatusRead
      nextStatusRead = undefined
      checked.resolve()
      await held
      return read
    },
    async (_dir, { endpoint }, message) => {
      sent.push({ device: endpoint.split('/').at(-1)!, message })
      if (failure) throw failure
    },
  )
  const app = createApi(dir, { events, notifier })
  stop = () => watcher?.kill()

  async function change(next: AgentStatuses) {
    statuses = next
    checked = Promise.withResolvers()
    events.changed()
    await checked.promise
    await Bun.sleep(0)
    return sent.splice(0)
  }
  async function login(
    device: string,
    action: 'register' | 'login' = 'login',
    mutedKinds?: NotificationKind[],
  ) {
    const cookie = (await submit(app, action)).headers.get('set-cookie')!.split(';')[0]!
    const response = await app.request('/notifications/subscription', {
      method: 'PUT',
      headers: headersFor(cookie),
      body: JSON.stringify({ ...target(device), mutedKinds }),
    })
    expect(response.status).toBe(200)
    await Bun.sleep(0)
    return cookie
  }
  return {
    app,
    notifier,
    exchanges,
    change,
    login,
    watcherCount: () => watchers,
    watcherExit: () => watcher!.exited,
    sent,
    findPullRequest: (result: typeof found) => (found = result),
    reserveRequest: () => {
      const { promise, resolve } =
        Promise.withResolvers<Awaited<NonNullable<typeof reservedRequest>>>()
      reservedRequest = promise
      return async (outcome: Parameters<typeof resolve>[0]) => {
        reservedRequest = undefined
        resolve(outcome)
        await Bun.sleep(0)
        return sent.splice(0).map(({ message }) => message.body)
      }
    },
    holdLookups: () => {
      const { promise, resolve } = Promise.withResolvers<void>()
      lookup = promise
      return resolve
    },
    holdNextStatusRead: () => {
      const { promise, resolve } = Promise.withResolvers<void>()
      nextStatusRead = promise
      return resolve
    },
    failWith: (error: unknown) => (failure = error),
    start: (initial: AgentStatuses) => (statuses = initial),
  }
}

test('a finished or waiting agent is announced once, and never for the state found at startup', async () => {
  const { start, login, change } = setup()
  start({ codex: { state: 'done' }, claude: { state: 'working' } })
  await login('phone', 'register')
  expect(await change({ codex: { state: 'done' }, claude: { state: 'working' } })).toEqual([])
  expect(
    await change({ codex: { state: 'done' }, claude: { state: 'done', title: '設計の相談' } }),
  ).toEqual([
    {
      device: 'phone',
      message: {
        title: 'claude',
        body: 'sandbox 完了しました',
        agentId: 'claude',
        hash: '#chat/sandbox/claude',
      },
    },
  ])
  expect(
    await change({ codex: { state: 'working', title: '題名' }, claude: { state: 'done' } }),
  ).toEqual([])
  expect(
    (await change({ codex: { state: 'blocked' }, claude: { state: 'done' } })).map(
      ({ message }) => [message.title, message.body],
    ),
  ).toEqual([['題名', 'sandbox 入力待ちです']])
})

test('a delegated agent without a name is announced by the request it was started for', async () => {
  const path = dir + '/agents.json'
  const agents: Agent[] = await Bun.file(path).json()
  await Bun.write(
    path,
    JSON.stringify(
      agents.map((agent) => ({
        ...agent,
        delegatedFrom: { agentId: 'agy', promptName: 'コードレビュー依頼' },
      })),
    ),
  )
  const { start, login, change } = setup()
  start({ codex: { state: 'working', title: '題名' }, claude: { state: 'working' } })
  await login('phone', 'register')
  const sent = await change({ codex: { state: 'done', title: '題名' }, claude: { state: 'done' } })
  expect(sent.map(({ message }) => message.title).toSorted()).toEqual([
    'claude',
    'コードレビュー依頼',
  ])
})

function recordExchange(
  exchanges: Exchanges,
  kind: 'request' | 'response',
  timestampMs: number,
  id = 'review',
  reviewer = 'claude',
) {
  const [sender, recipient] = kind === 'request' ? ['codex', reviewer] : [reviewer, 'codex']
  exchanges.reserve({
    id,
    kind,
    sender,
    recipient,
    session: sender + '-session',
    targetSession: recipient + '-session',
    text: kind,
  })
  exchanges.complete(id, kind, timestampMs)
}

test('an agent that answered a request during the turn finishes silently, and its requester is announced', async () => {
  const { start, login, change, exchanges } = setup()
  const finishedAgents = async (next: AgentStatuses) =>
    (await change(next)).map(({ message }) => message.agentId)
  const exchange = (kind: 'request' | 'response', timestampMs: number) =>
    recordExchange(exchanges, kind, timestampMs)
  start({ codex: { state: 'done' }, claude: { state: 'working', sinceMs: 1000 } })
  await login('phone', 'register')
  exchange('request', 900)
  expect(await finishedAgents({ claude: { state: 'done' } })).toEqual(['claude'])
  await change({ codex: { state: 'done' }, claude: { state: 'working', sinceMs: 2000 } })
  exchange('response', 2500)
  expect(
    await finishedAgents({
      codex: { state: 'working', sinceMs: 2600 },
      claude: { state: 'done' },
    }),
  ).toEqual([])
  expect(
    await finishedAgents({
      codex: { state: 'done' },
      claude: { state: 'working', sinceMs: 3000 },
    }),
  ).toEqual(['codex'])
  expect(await finishedAgents({ claude: { state: 'done' } })).toEqual(['claude'])
  await change({ claude: { state: 'working', sinceMs: 2000 } })
  expect(await finishedAgents({ claude: { state: 'blocked' } })).toEqual(['claude'])
})

test('only a confirmation that follows a start counts as waiting', async () => {
  const { start, login, change } = setup()
  start({ codex: { state: 'starting' }, claude: { state: 'idle' }, agy: { state: 'starting' } })
  await login('phone', 'register')
  const announced = await change({
    codex: { state: 'confirm' },
    claude: { state: 'confirm' },
    agy: { state: 'done' },
  })
  expect(announced.map(({ message }) => message.agentId)).toEqual(['codex'])
  expect(await change({ codex: { state: 'blocked' } })).toEqual([])
})

test('an agent stopped by an error is announced once', async () => {
  const { start, login, change } = setup()
  start({ codex: { state: 'working', title: '題名' } })
  await login('phone', 'register')
  expect(
    (await change({ codex: { state: 'error' } })).map(({ message }) => [
      message.title,
      message.body,
    ]),
  ).toEqual([['題名', 'sandbox エラーで止まりました']])
  expect(await change({ codex: { state: 'error' } })).toEqual([])
})

test('each device receives only the kinds it has not muted', async () => {
  const { start, login, change } = setup()
  const working: AgentStatuses = { codex: { state: 'working' } }
  start(working)
  await login('all', 'register')
  await login('attention', 'login', ['completed'])
  await login('completed', 'login', ['attention'])
  await login('none', 'login', ['attention', 'completed'])
  const devicesFor = async (state: string) => {
    const devices = (await change({ codex: { state } })).map(({ device }) => device)
    await change(working)
    return devices
  }
  expect(await devicesFor('blocked')).toEqual(['all', 'attention'])
  expect(await devicesFor('error')).toEqual(['all', 'attention'])
  expect(await devicesFor('done')).toEqual(['all', 'completed'])
})

async function setupPullRequestTurns(before: PullRequest | null) {
  const { start, login, change, findPullRequest } = setup()
  start({ codex: { state: 'idle' } })
  await login('all', 'register')
  await login('pull', 'login', ['attention', 'completed'])
  await login('completed', 'login', ['attention', 'pullRequest'])
  findPullRequest(before)
  return {
    change,
    finishTurn: async (after: PullRequest | null) => {
      await change({ codex: { state: 'working' } })
      findPullRequest(after)
      return (await change({ codex: { state: 'done' } })).map(
        ({ device, message }) => device + ' ' + message.body,
      )
    },
  }
}

const plainCompletion = ['all sandbox 完了しました', 'completed sandbox 完了しました']
const pullRequestCompletion = [
  'all sandbox 完了しました（PR #7）',
  'pull sandbox 完了しました（PR #7）',
]

test('a turn that opens or updates a pull request is announced as its own kind', async () => {
  const { finishTurn } = await setupPullRequestTurns(null)
  expect(await finishTurn(pullRequest(7))).toEqual(pullRequestCompletion)
  expect(await finishTurn(pullRequest(7))).toEqual(plainCompletion)
  expect(await finishTurn(pullRequest(7, 'b'))).toEqual(pullRequestCompletion)
})

test('a turn without a pull request or with a merged one is an ordinary completion', async () => {
  const { finishTurn } = await setupPullRequestTurns(null)
  expect(await finishTurn(null)).toEqual(plainCompletion)
  expect(await finishTurn(pullRequest(7, 'a', true))).toEqual(plainCompletion)
})

test('a pull request opened before a confirmation still belongs to the turn', async () => {
  const { change, finishTurn } = await setupPullRequestTurns(pullRequest(7))
  await change({ codex: { state: 'working' } })
  await change({ codex: { state: 'blocked' } })
  expect(await finishTurn(pullRequest(7, 'b'))).toEqual(pullRequestCompletion)
})

test('a completion reaches both kinds when the pull request cannot be compared', async () => {
  const { start, login, change, findPullRequest } = setup()
  start({ codex: { state: 'working' } })
  await login('pull', 'register', ['completed'])
  await login('completed', 'login', ['pullRequest'])
  const finish = async () =>
    (await change({ codex: { state: 'done' } })).map(
      ({ device, message }) => device + ' ' + message.body,
    )
  const both = ['pull sandbox 完了しました', 'completed sandbox 完了しました']
  findPullRequest(pullRequest(7))
  expect(await finish()).toEqual(both)
  await change({ codex: { state: 'working' } })
  findPullRequest(new Error('gh failed'))
  expect(await finish()).toEqual(both)
  await change({ codex: { state: 'working' } })
  findPullRequest(pullRequest(7))
  expect(await finish()).toEqual(both)
})

test('a pull request named only in a reply recorded just after the turn is found', async () => {
  await Bun.$`git -C ${dir}/sandbox remote add origin git@github.com:example/acme.git`.quiet()
  const messages: Message[] = []
  const github = new PullRequests(async ([, command]) =>
    command === 'list'
      ? []
      : { number: 7, state: 'OPEN', isCrossRepository: false, headRefOid: 'a' },
  )
  const { start, login, change, sent } = setup(github, messages)
  start({ codex: { state: 'idle' } })
  await login('phone', 'register')
  await change({ codex: { state: 'working' } })
  await Bun.sleep(600)
  await change({ codex: { state: 'done' } })
  await Bun.sleep(100)
  messages.push({ role: 'assistant', text: pullRequest(7).url, timestampMs: null })
  while (!sent.length) await Bun.sleep(10)
  expect(sent.map(({ message }) => message.body)).toEqual(['sandbox 完了しました（PR #7）'])
})

test('the device showing the conversation is skipped until it stops viewing', async () => {
  const { app, start, login, change } = setup()
  start({ codex: { state: 'working' }, claude: { state: 'working' } })
  const phone = await login('phone', 'register')
  await login('desktop')
  const view = (viewing: boolean) =>
    app.request('/notifications/viewing', {
      method: 'POST',
      headers: headersFor(phone),
      body: JSON.stringify({ agentId: 'codex', viewing }),
    })
  const recipients = async (next: AgentStatuses) =>
    (await change(next)).map(({ device, message }) => device + ' ' + message.agentId)
  await view(true)
  expect(await recipients({ codex: { state: 'done' }, claude: { state: 'done' } })).toEqual([
    'desktop codex',
    'phone claude',
    'desktop claude',
  ])
  await view(false)
  await change({ codex: { state: 'working' }, claude: { state: 'done' } })
  expect(await recipients({ codex: { state: 'done' }, claude: { state: 'done' } })).toEqual([
    'phone codex',
    'desktop codex',
  ])
})

test('an agent switched off stays silent on every device until it is switched on', async () => {
  const { app, start, login, change } = setup()
  start({ codex: { state: 'working' } })
  const cookie = await login('phone', 'register')
  const setEnabled = (id: string, enabled: unknown) =>
    app.request('/agents/' + id + '/notifications', {
      method: 'PUT',
      headers: headersFor(cookie),
      body: JSON.stringify({ enabled }),
    })
  const codexSetting = async () => {
    const response = await app.request('/projects', { headers: { cookie } })
    const [project] = (await response.json()) as { agents: { id: string }[] }[]
    return project.agents.find(({ id }) => id === 'codex')
  }
  expect((await setEnabled('codex', 'no')).status).toBe(400)
  expect((await setEnabled('unknown', false)).status).toBe(404)
  expect((await setEnabled('codex', false)).status).toBe(200)
  expect(await codexSetting()).toMatchObject({ notificationsDisabled: true })
  expect(await change({ codex: { state: 'done' } })).toEqual([])
  await setEnabled('codex', true)
  expect(await codexSetting()).not.toHaveProperty('notificationsDisabled')
  await change({ codex: { state: 'working' } })
  expect(await change({ codex: { state: 'done' } })).toHaveLength(1)
})

test('terminals are watched only while a device is subscribed, and logging out unsubscribes', async () => {
  const { app, login, notifier, watcherCount, watcherExit } = setup()
  notifier.watchWhileSubscribed()
  expect(watcherCount()).toBe(0)
  const phone = await login('phone', 'register')
  const desktop = await login('desktop')
  expect(watcherCount()).toBe(1)
  await app.request('/auth/logout', { method: 'POST', headers: { cookie: phone } })
  expect(activeSubscriptions(dir).map(({ endpoint }) => endpoint)).toEqual([
    target('desktop').endpoint,
  ])
  expect(await Promise.race([watcherExit(), Bun.sleep(50).then(() => 'running')])).toBe('running')
  await app.request('/notifications/subscription', {
    method: 'DELETE',
    headers: { cookie: desktop },
  })
  await watcherExit()
})

test('a subscription the push service has dropped is removed, other failures keep it', async () => {
  const { start, login, change, failWith } = setup()
  start({ codex: { state: 'working' } })
  await login('phone', 'register')
  const rejected = (statusCode: number) => new WebPushError('', statusCode, {}, '', '')
  failWith(rejected(500))
  await change({ codex: { state: 'done' } })
  expect(activeSubscriptions(dir)).toHaveLength(1)
  await change({ codex: { state: 'working' } })
  failWith(rejected(410))
  await change({ codex: { state: 'done' } })
  await Bun.sleep(0)
  expect(activeSubscriptions(dir)).toEqual([])
})

test('a subscription needs a login, an https endpoint, usable keys and known kinds', async () => {
  const { app, login } = setup()
  const put = (cookie: string, body: unknown) =>
    app.request('/notifications/subscription', {
      method: 'PUT',
      headers: headersFor(cookie),
      body: JSON.stringify(body),
    })
  expect((await put('', target('phone'))).status).toBe(401)
  const cookie = await login('phone', 'register')
  const { endpoint, keys } = target('other')
  for (const body of [
    null,
    { endpoint: 'http://push.example/other', keys },
    { endpoint, keys: { ...keys, auth: 'short' } },
    { endpoint },
    { endpoint, keys, mutedKinds: ['unknown'] },
    { endpoint, keys, mutedKinds: 'completed' },
  ])
    expect((await put(cookie, body)).status).toBe(400)
  expect(activeSubscriptions(dir)).toHaveLength(1)
})

test('a review loop is announced once at its end, as an update of the pull request it changed', async () => {
  const { start, login, change, exchanges, findPullRequest } = setup()
  start({ codex: { state: 'done', sinceMs: 500 } })
  await login('phone', 'register', ['completed'])
  const finishTurn = async (startedMs: number, work: () => void) => {
    await change({ codex: { state: 'working', sinceMs: startedMs } })
    work()
    return (await change({ codex: { state: 'done', sinceMs: startedMs + 500 } })).map(
      ({ message }) => message.body,
    )
  }
  findPullRequest(pullRequest(7, 'a'))
  expect(
    await finishTurn(1000, () => {
      findPullRequest(pullRequest(7, 'b'))
      recordExchange(exchanges, 'request', 1400, 'first')
    }),
  ).toEqual([])
  recordExchange(exchanges, 'response', 1900, 'first')
  expect(
    await finishTurn(2000, () => {
      findPullRequest(pullRequest(7, 'c'))
      recordExchange(exchanges, 'request', 2400, 'second')
    }),
  ).toEqual([])
  recordExchange(exchanges, 'response', 2900, 'second')
  expect(await finishTurn(3000, () => {})).toEqual(['sandbox 完了しました（PR #7）'])
  expect(await finishTurn(4000, () => {})).toEqual([])
})

async function finishTurnWithReservedRequest(mutedKinds: NotificationKind[]) {
  const context = setup()
  const { start, login, change, findPullRequest, reserveRequest } = context
  start({ codex: { state: 'done', sinceMs: 500 } })
  const cookie = await login('phone', 'register', mutedKinds)
  const settleRequest = reserveRequest()
  await change({ codex: { state: 'working', sinceMs: 1000 } })
  findPullRequest(pullRequest(7))
  expect(await change({ codex: { state: 'done', sinceMs: 1500 } })).toEqual([])
  const finishTurn = async (startedMs: number) => {
    await change({ codex: { state: 'working', sinceMs: startedMs } })
    return (await change({ codex: { state: 'done', sinceMs: startedMs + 500 } })).map(
      ({ message }) => message.body,
    )
  }
  return { ...context, cookie, settleRequest, finishTurn }
}

test('a pull request with a reserved review is announced once the review ends, even without findings', async () => {
  const { exchanges, settleRequest, finishTurn } = await finishTurnWithReservedRequest([
    'completed',
    'attention',
  ])
  recordExchange(exchanges, 'request', 1700)
  expect(await settleRequest('sent')).toEqual([])
  expect(await finishTurn(1800)).toEqual([])
  recordExchange(exchanges, 'response', 2900)
  expect(await finishTurn(3000)).toEqual(['sandbox 完了しました（PR #7）'])
  expect(await finishTurn(4000)).toEqual([])
})

test('a completion is announced late when its reserved request is not sent', async () => {
  const { settleRequest, finishTurn } = await finishTurnWithReservedRequest(['completed'])
  expect(await settleRequest('notSent')).toEqual(['sandbox 完了しました（PR #7）'])
  expect(await finishTurn(2000)).toEqual([])
})

test('a reserved request that could not be delivered needs attention', async () => {
  const { settleRequest } = await finishTurnWithReservedRequest(['completed', 'pullRequest'])
  expect(await settleRequest({ undeliveredTo: 'claude' })).toEqual([
    'sandbox 完了しましたが、予約した依頼を送れていません',
  ])
})

test.each([
  ['stays undelivered', undefined, []],
  ['reaches another agent', 'agy', []],
  ['is delivered late', 'claude', ['sandbox 完了しました（PR #7）']],
] as const)(
  'a pull request is carried over to the end of the review only if its request is delivered: %s',
  async (_when, deliveredTo, expected) => {
    const { exchanges, settleRequest, finishTurn } = await finishTurnWithReservedRequest([
      'completed',
    ])
    expect(await settleRequest({ undeliveredTo: 'claude' })).toHaveLength(1)
    if (deliveredTo) {
      recordExchange(exchanges, 'request', 1700, 'late', deliveredTo)
      recordExchange(exchanges, 'response', 1900, 'late', deliveredTo)
    }
    expect(await finishTurn(2000)).toEqual([...expected])
  },
)

test('an agent switched off while its completion was held stays silent', async () => {
  const { app, cookie, settleRequest } = await finishTurnWithReservedRequest([])
  await app.request('/agents/codex/notifications', {
    method: 'PUT',
    headers: headersFor(cookie),
    body: JSON.stringify({ enabled: false }),
  })
  expect(await settleRequest('notSent')).toEqual([])
})

test('work that resumed before its reserved request was settled is announced only at its own end', async () => {
  const { change, settleRequest } = await finishTurnWithReservedRequest(['completed'])
  await change({ codex: { state: 'working', sinceMs: 2000 } })
  expect(await settleRequest('notSent')).toEqual([])
  expect(
    (await change({ codex: { state: 'done', sinceMs: 2500 } })).map(({ message }) => message.body),
  ).toEqual(['sandbox 完了しました（PR #7）'])
})

test('a request that was never answered does not silence the later turns of its requester', async () => {
  const { start, login, change, exchanges } = setup()
  start({ codex: { state: 'working', sinceMs: 1000 } })
  await login('phone', 'register')
  recordExchange(exchanges, 'request', 1400)
  expect(await change({ codex: { state: 'done', sinceMs: 1500 } })).toEqual([])
  await change({ codex: { state: 'working', sinceMs: 2000 } })
  expect(await change({ codex: { state: 'done', sinceMs: 2500 } })).toHaveLength(1)
})

test('a turn that leaves its request unanswered needs attention, but the next one does not', async () => {
  const { start, login, change, exchanges } = setup()
  start({ claude: { state: 'done', sinceMs: 500 } })
  await login('phone', 'register', ['completed', 'pullRequest'])
  const finishTurn = async (startedMs: number) => {
    await change({ claude: { state: 'working', sinceMs: startedMs } })
    return (await change({ claude: { state: 'done', sinceMs: startedMs + 500 } })).map(
      ({ message }) => message.body,
    )
  }
  recordExchange(exchanges, 'request', 400, 'before the previous turn ended')
  expect(await finishTurn(1000)).toEqual([])
  recordExchange(exchanges, 'request', 1900)
  expect(await finishTurn(2000)).toEqual(['sandbox 依頼に回答せずに完了しました'])
  expect(await finishTurn(3000)).toEqual([])
})

test('answering only one of two requests still needs attention', async () => {
  const { start, login, change, exchanges } = setup()
  start({ claude: { state: 'done', sinceMs: 500 } })
  await login('phone', 'register')
  recordExchange(exchanges, 'request', 900, 'answered')
  recordExchange(exchanges, 'request', 900, 'forgotten')
  await change({ claude: { state: 'working', sinceMs: 1000 } })
  recordExchange(exchanges, 'response', 1400, 'answered')
  expect(
    (await change({ claude: { state: 'done', sinceMs: 1500 } })).map(({ message }) => message.body),
  ).toEqual(['sandbox 依頼に回答せずに完了しました'])
})

test.each([
  ['before it was seen resting is ignored', -60_000, 'sandbox 完了しました'],
  ['while it was resting needs attention', 5, 'sandbox 依頼に回答せずに完了しました'],
])(
  'without a previous turn, an unanswered request received %s',
  async (_when, requestedAfterMs, body) => {
    const { start, login, change, exchanges } = setup()
    start({ claude: { state: 'idle' } })
    await login('phone', 'register')
    const nowMs = Date.now()
    recordExchange(exchanges, 'request', nowMs + requestedAfterMs)
    await change({ claude: { state: 'working', sinceMs: nowMs + 10 } })
    expect(
      (await change({ claude: { state: 'done', sinceMs: nowMs + 20 } })).map(
        ({ message }) => message.body,
      ),
    ).toEqual([body])
  },
)

test('what happened while no device was subscribed does not affect the next completion', async () => {
  const { app, start, login, change, exchanges, findPullRequest } = setup()
  findPullRequest(pullRequest(7, 'a'))
  start({ codex: { state: 'done', sinceMs: 1500 }, claude: { state: 'idle' } })
  const cookie = await login('phone', 'register')
  await change({ codex: { state: 'working', sinceMs: 2000 }, claude: { state: 'idle' } })
  recordExchange(exchanges, 'request', 2400)
  expect(
    await change({ codex: { state: 'done', sinceMs: 2500 }, claude: { state: 'idle' } }),
  ).toEqual([])
  await app.request('/auth/logout', { method: 'POST', headers: { cookie } })
  findPullRequest(pullRequest(7, 'b'))
  await Bun.sleep(5)
  recordExchange(exchanges, 'request', Date.now(), 'while unsubscribed')
  await Bun.sleep(5)
  start({ codex: { state: 'done', sinceMs: Date.now() }, claude: { state: 'idle' } })
  await login('phone')
  const startedMs = Date.now() + 10
  await change({
    codex: { state: 'working', sinceMs: startedMs },
    claude: { state: 'working', sinceMs: startedMs },
  })
  expect(
    (await change({ codex: { state: 'done' }, claude: { state: 'done' } }))
      .map(({ message }) => message.agentId + ' ' + message.body)
      .sort(),
  ).toEqual(['claude sandbox 完了しました', 'codex sandbox 完了しました'])
})

test('a status read left over from before unsubscribing never reaches the next subscription', async () => {
  const { app, start, login, change, sent, holdNextStatusRead } = setup()
  start({ codex: { state: 'working' } })
  const cookie = await login('phone', 'register')
  const finishStatusRead = holdNextStatusRead()
  expect(await change({ codex: { state: 'done' } })).toEqual([])
  await app.request('/auth/logout', { method: 'POST', headers: { cookie } })
  await login('phone')
  finishStatusRead()
  await Bun.sleep(10)
  expect(sent).toEqual([])
})

test('a pull request from another worktree is found when the branch already has one', async () => {
  await Bun.$`git -C ${dir}/sandbox remote add origin git@github.com:example/acme.git`.quiet()
  const item = (number: number) => ({
    number,
    state: 'OPEN',
    isCrossRepository: false,
    headRefOid: 'a',
  })
  const messages: Message[] = [{ role: 'assistant', text: pullRequest(7).url, timestampMs: null }]
  const github = new PullRequests(async ([, command, number]) =>
    command === 'list' ? [item(7)] : item(Number(number)),
  )
  const { start, login, change, sent } = setup(github, messages)
  start({ codex: { state: 'idle' } })
  await login('phone', 'register', ['completed'])
  await change({ codex: { state: 'working' } })
  await Bun.sleep(600)
  messages.push({ role: 'assistant', text: pullRequest(8).url, timestampMs: null })
  await change({ codex: { state: 'done' } })
  while (!sent.length) await Bun.sleep(10)
  expect(sent.map(({ message }) => message.body)).toEqual(['sandbox 完了しました（PR #8）'])
})

test('a completion that was looked up slowly never replaces a newer notice on the same device', async () => {
  const { start, login, change, findPullRequest, holdLookups } = setup()
  start({ codex: { state: 'idle' } })
  await login('all', 'register')
  await login('pull', 'login', ['attention', 'completed'])
  await change({ codex: { state: 'working' } })
  findPullRequest(pullRequest(7))
  const finishLookups = holdLookups()
  expect(await change({ codex: { state: 'done' } })).toEqual([])
  await change({ codex: { state: 'working' } })
  const devices = (sent: Awaited<ReturnType<typeof change>>) =>
    sent.map(({ device, message }) => device + ' ' + message.body)
  expect(devices(await change({ codex: { state: 'blocked' } }))).toEqual([
    'all sandbox 入力待ちです',
  ])
  finishLookups()
  expect(devices(await change({ codex: { state: 'blocked' } }))).toEqual([
    'pull sandbox 完了しました（PR #7）',
  ])
})
