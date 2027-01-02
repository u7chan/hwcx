import { expect, test } from 'bun:test'
import { withoutIds } from '../../helpers'
import { appendFile, mkdtemp, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { maxThreads } from '../../../src/server/conversation/threads'
import {
  claudeContext,
  hasUnknownClaudeCommand,
  listThreadsIn,
  parseClaudeHistory,
  parseClaudeTurnTimes,
  readClaudeTitle,
} from '../../../src/server/providers/claude'
const sandbox = '/test/repo'

test('Claude rejects a command only when it was reported unknown after sending', () => {
  const timestamp = '2026-01-01T00:00:01Z'
  const sentAtMs = Date.parse(timestamp)
  const row = { type: 'system', subtype: 'informational', timestamp }
  const unknown = (content: string) => JSON.stringify({ ...row, content })
  const rejected = (content: string, sinceMs = sentAtMs) =>
    hasUnknownClaudeCommand(content, '/hlep', sinceMs)
  expect(rejected(unknown('Unknown command: /hlep'))).toBe(true)
  expect(rejected(unknown('Unknown command: /hlep. Did you mean /help?'))).toBe(true)
  expect(rejected(unknown('Unknown command: /hlep'), sentAtMs + 1)).toBe(false)
  expect(rejected(unknown('Unknown command: /other'))).toBe(false)
})

test('Claude turn times come from the last human prompt and the last reply', () => {
  const at = (second: number) => new Date(second * 1000).toISOString()
  const rows = [
    { type: 'user', origin: { kind: 'human' }, timestamp: at(1) },
    { type: 'assistant', timestamp: at(2) },
    { type: 'user', origin: { kind: 'human' }, timestamp: at(3) },
    { type: 'user', timestamp: at(4) },
    { type: 'assistant', timestamp: at(5) },
    { type: 'assistant', isSidechain: true, timestamp: at(6) },
    { type: 'user', origin: { kind: 'task-notification' }, timestamp: at(7) },
  ]
  expect(parseClaudeTurnTimes(rows.map((row) => JSON.stringify(row)).join('\n'))).toEqual({
    promptedAtMs: 3000,
    repliedAtMs: 5000,
  })
})

test('Claude history keeps messages recorded after the agent changes directory', () => {
  const moved = sandbox + '/packages/app'
  const content = [
    { type: 'user', cwd: sandbox, message: { role: 'user', content: 'hello' } },
    {
      type: 'assistant',
      cwd: moved,
      message: { role: 'assistant', content: [{ type: 'text', text: 'moved' }] },
    },
    {
      type: 'attachment',
      cwd: moved,
      attachment: {
        type: 'queued_command',
        commandMode: 'prompt',
        origin: { kind: 'human' },
        prompt: 'also this',
      },
    },
  ]
    .map((row) => JSON.stringify({ ...row, sessionId: 'active' }))
    .join('\n')
  const texts = (cwd: string) =>
    parseClaudeHistory(content, 'active', cwd).messages.map((message) => message.text)
  expect(texts(sandbox)).toEqual(['hello', 'moved', 'also this'])
  expect(texts(moved)).toEqual([])
})

test('Claude history only includes visible text from the selected sandbox session', () => {
  const row = {
    cwd: sandbox,
    sessionId: 'active',
    type: 'user',
    message: { role: 'user', content: 'hello' },
    timestamp: '2026-01-01T00:00:00Z',
  }
  const content = [
    row,
    { ...row, sessionId: 'other' },
    { ...row, isMeta: true },
    { ...row, message: { role: 'user', content: [{ type: 'tool_result', content: 'hidden' }] } },
    {
      ...row,
      type: 'assistant',
      message: {
        role: 'assistant',
        model: 'claude-haiku-5-5',
        content: [
          { type: 'thinking', text: 'hidden' },
          { type: 'text', text: 'hi' },
        ],
      },
    },
  ]
    .map((item) => JSON.stringify(item))
    .join('\n')
  const timestampMs = Date.parse(row.timestamp)
  const history = parseClaudeHistory(content + '\n{', 'active', sandbox)
  expect(history.modelId).toBe('claude-haiku-5-5')
  expect(withoutIds(history.messages)).toEqual([
    { role: 'user', text: 'hello', timestampMs },
    { role: 'assistant', text: 'hi', timestampMs },
  ])
})

test('Claude /clear leaves the new conversation empty until the first message', () => {
  const user = (content: string) =>
    JSON.stringify({
      type: 'user',
      cwd: sandbox,
      sessionId: 'new',
      message: { role: 'user', content },
    })
  const clear = user(
    '<command-name>/clear</command-name>\n    <command-message>clear</command-message>\n    <command-args></command-args>',
  )
  expect(parseClaudeHistory(clear, 'new', sandbox).messages).toEqual([])
  const text = '/clear の使い方を教えて'
  expect(
    withoutIds(parseClaudeHistory(clear + '\n' + user(text), 'new', sandbox).messages),
  ).toEqual([{ role: 'user', text, timestampMs: null }])
})

test('Claude interruption markers belong to the previous turn and are not user prompts', () => {
  const row = (role: string, content: unknown) =>
    JSON.stringify({ type: role, cwd: sandbox, sessionId: 'active', message: { role, content } })
  const history = [
    row('user', 'first'),
    row('assistant', 'partial'),
    row('user', [{ type: 'text', text: '[Request interrupted by user for tool use]' }]),
    row('user', 'second'),
    row('user', '[Request interrupted by user]'),
    row('user', 'third'),
  ]
  expect(
    parseClaudeHistory(history.join('\n'), 'active', sandbox).messages.map((m) => [
      m.text,
      m.turnEndStatus,
    ]),
  ).toEqual([
    ['first', undefined],
    ['partial', 'interrupted'],
    ['second', 'interrupted'],
    ['third', undefined],
  ])
})

test('Claude shows user shell commands and Bash tool calls with their output', () => {
  const row = (role: string, content: unknown) =>
    JSON.stringify({ type: role, cwd: sandbox, sessionId: 'active', message: { role, content } })
  const history = [
    row('user', '<bash-input>ls -la</bash-input>'),
    row('user', '<bash-stdout>a.txt</bash-stdout><bash-stderr>warn</bash-stderr>'),
    row('user', 'run it'),
    row('assistant', [
      {
        type: 'tool_use',
        id: 'one',
        name: 'Bash',
        input: { command: 'cat a.txt', description: 'Show a.txt' },
      },
    ]),
    row('assistant', [{ type: 'tool_use', id: 'two', name: 'Read', input: { path: 'a.txt' } }]),
    row('user', [
      { type: 'tool_result', tool_use_id: 'one', content: [{ type: 'text', text: 'hello' }] },
    ]),
    row('assistant', 'ok'),
  ]
  const failed = [
    ...history.slice(0, 5),
    row('user', [
      { type: 'tool_result', tool_use_id: 'one', is_error: true, content: 'Exit code 2\nerror' },
    ]),
  ]
  expect(parseClaudeHistory(failed.join('\n'), 'active', sandbox).messages[2]).toMatchObject({
    exitCode: 2,
    commandFailed: true,
  })
  expect(withoutIds(parseClaudeHistory(history.join('\n'), 'active', sandbox).messages)).toEqual([
    { role: 'command', text: 'ls -la', ranBy: 'user', output: 'a.txt\nwarn', timestampMs: null },
    { role: 'user', text: 'run it', timestampMs: null },
    {
      role: 'command',
      text: 'cat a.txt',
      ranBy: 'agent',
      description: 'Show a.txt',
      output: 'hello',
      timestampMs: null,
    },
    { role: 'assistant', text: 'ok', timestampMs: null },
  ])
})

test('Claude shows MCP tool calls with arguments and results, except the built-in server', () => {
  const row = (role: string, content: unknown) =>
    JSON.stringify({ type: role, cwd: sandbox, sessionId: 'active', message: { role, content } })
  const use = (id: string, name: string, input = {}) => ({ type: 'tool_use', id, name, input })
  const history = [
    row('assistant', [
      use('one', 'mcp__demo_calc__divide__all', { a: 1, b: 0 }),
      use('two', 'mcp__hwcx__request', { text: 'hi' }),
    ]),
    row('user', [{ type: 'tool_result', tool_use_id: 'one', is_error: true, content: 'zero' }]),
    row('user', [{ type: 'tool_result', tool_use_id: 'two', content: 'sent' }]),
  ]
  expect(withoutIds(parseClaudeHistory(history.join('\n'), 'active', sandbox).messages)).toEqual([
    {
      role: 'command',
      text: '{"a":1,"b":0}',
      mcpTool: { server: 'demo_calc', name: 'divide__all' },
      ranBy: 'agent',
      output: 'zero',
      commandFailed: true,
      timestampMs: null,
    },
  ])
})

test('Claude shows MCP calls under the server names given to the agent', () => {
  const calls = [
    'mcp__team__docs__read',
    'mcp__team__docs__',
    'mcp__team__list',
    'mcp__hwcx__extra__run',
    'mcp__a__b__c',
  ]
  const content = calls.map((name) => ({ type: 'tool_use', id: name, name, input: {} }))
  const row = {
    type: 'assistant',
    cwd: sandbox,
    sessionId: 'active',
    message: { role: 'assistant', content },
  }
  const given = ['team', 'team__docs', 'hwcx__extra']
  const { messages } = parseClaudeHistory(JSON.stringify(row), 'active', sandbox, given)
  expect(messages.map(({ mcpTool }) => mcpTool)).toEqual([
    { server: 'team__docs', name: 'read' },
    { server: 'team', name: 'docs__' },
    { server: 'team', name: 'list' },
    { server: 'hwcx__extra', name: 'run' },
    { server: 'a', name: 'b__c' },
  ])
})

test('Claude tool calls have no output until their result arrives, even an empty one', () => {
  const row = (role: string, content: unknown) =>
    JSON.stringify({ type: role, cwd: sandbox, sessionId: 'active', message: { role, content } })
  const history = [
    row('assistant', [
      { type: 'tool_use', id: 'one', name: 'Bash', input: { command: 'sleep 1' } },
      { type: 'tool_use', id: 'two', name: 'mcp__demo__wait', input: {} },
    ]),
    row('user', [{ type: 'tool_result', tool_use_id: 'one', content: '' }]),
  ]
  const { messages } = parseClaudeHistory(history.join('\n'), 'active', sandbox)
  expect(messages.map(({ output }) => output)).toEqual(['', undefined])
})

test('Claude shows slash commands with their output instead of the raw tags', () => {
  const row = (role: string, content: unknown) =>
    JSON.stringify({ type: role, cwd: sandbox, sessionId: 'active', message: { role, content } })
  const slash = (name: string, args: string) =>
    `<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>`
  const history = [
    row('user', slash('login', '')),
    row('user', '<local-command-stdout>Login successful</local-command-stdout>'),
    row('user', slash('model', 'opus')),
    row(
      'user',
      '<local-command-stdout>\u001b[2mSet model to `Opus 5.5`\u001b[22m</local-command-stdout>',
    ),
    row('user', 'hello'),
  ]
  expect(withoutIds(parseClaudeHistory(history.join('\n'), 'active', sandbox).messages)).toEqual([
    {
      role: 'command',
      text: '/login',
      ranBy: 'user',
      slashCommand: true,
      output: 'Login successful',
      timestampMs: null,
    },
    {
      role: 'command',
      text: '/model opus',
      ranBy: 'user',
      slashCommand: true,
      output: 'Set model to `Opus 5.5`',
      timestampMs: null,
    },
    { role: 'user', text: 'hello', timestampMs: null },
  ])
})

test('Claude shows skill runs as typed messages instead of the raw tags', () => {
  const row = (role: string, content: unknown, isMeta = false) =>
    JSON.stringify({
      type: role,
      cwd: sandbox,
      sessionId: 'active',
      isMeta,
      message: { role, content },
    })
  const skill = '<command-message>review</command-message>\n<command-name>/review</command-name>'
  const history = [
    row('user', skill),
    row('user', [{ type: 'text', text: 'Skill instructions' }], true),
    row('assistant', [{ type: 'text', text: 'Reviewed' }]),
    row('user', skill + '\n<command-args>src/a.ts\n<b>all</b></command-args>'),
  ]
  expect(withoutIds(parseClaudeHistory(history.join('\n'), 'active', sandbox).messages)).toEqual([
    { role: 'user', text: '/review', timestampMs: null },
    { role: 'assistant', text: 'Reviewed', timestampMs: null },
    { role: 'user', text: '/review src/a.ts\n<b>all</b>', timestampMs: null },
  ])
})

test('Claude shows messages typed by the user that it read in the middle of a turn', () => {
  const row = { cwd: sandbox, sessionId: 'active', timestamp: '2026-01-01T00:00:00Z' }
  const queued = (prompt: string, fields: object = {}) => ({
    ...row,
    type: 'attachment',
    attachment: {
      type: 'queued_command',
      commandMode: 'prompt',
      origin: { kind: 'human' },
      prompt,
      ...fields,
    },
  })
  const history = [
    { ...row, type: 'user', message: { role: 'user', content: 'first' } },
    queued('added'),
    queued('finished task', { commandMode: 'task-notification' }),
    queued('from another agent', { origin: { kind: 'peer' } }),
    { ...queued('other session'), sessionId: 'other' },
    { ...queued('subagent'), isSidechain: true },
    { ...row, type: 'attachment', attachment: { type: 'total_tokens_reminder' } },
  ]
  const timestampMs = Date.parse(row.timestamp)
  expect(
    withoutIds(
      parseClaudeHistory(history.map((item) => JSON.stringify(item)).join('\n'), 'active', sandbox)
        .messages,
    ),
  ).toEqual([
    { role: 'user', text: 'first', timestampMs },
    { role: 'user', text: 'added', sentMidTurn: true, timestampMs },
  ])
})

test('Claude shows background task notifications instead of treating them as user messages', () => {
  const notification = (content: string) =>
    JSON.stringify({
      type: 'user',
      cwd: sandbox,
      sessionId: 'active',
      origin: { kind: 'task-notification' },
      message: {
        role: 'user',
        content: `<task-notification>\n<task-id>b1</task-id>\n${content}\n</task-notification>`,
      },
      timestamp: '2026-01-01T00:00:00Z',
    })
  const content = [
    notification(
      '<status>failed</status>\n<summary>Background command "echo "a"\nexit 1" failed with exit code 1</summary>',
    ),
    notification('<summary>Monitor event: "CI"</summary>\n<event>verify: completed</event>'),
    notification(
      "<status>stopped</status>\n<summary>Background shell command didn't finish</summary>\n<note>No record.</note>",
    ),
  ].join('\n')
  const timestampMs = Date.parse('2026-01-01T00:00:00Z')
  expect(withoutIds(parseClaudeHistory(content, 'active', sandbox).messages)).toEqual([
    {
      role: 'notification',
      text: 'echo "a"\nexit 1',
      taskStatus: 'failed',
      output: 'failed with exit code 1',
      timestampMs,
    },
    {
      role: 'notification',
      text: 'CI',
      taskStatus: undefined,
      output: 'verify: completed',
      timestampMs,
    },
    {
      role: 'notification',
      text: "Background shell command didn't finish",
      taskStatus: 'stopped',
      output: 'No record.',
      timestampMs,
    },
  ])
})

test('Claude places the manual compact request before its boundary despite log order', () => {
  const timestamp = '2026-01-01T00:00:08Z'
  const started = '2026-01-01T00:00:00Z'
  const rows = [
    { type: 'system', subtype: 'compact_boundary', timestamp },
    {
      type: 'user',
      timestamp: started,
      message: {
        role: 'user',
        content:
          '<command-name>/compact</command-name><command-message>compact</command-message><command-args></command-args>',
      },
    },
    {
      type: 'user',
      timestamp,
      message: { role: 'user', content: '<local-command-stdout>Compacted</local-command-stdout>' },
    },
  ]
  const content = rows
    .map((row) => JSON.stringify({ ...row, sessionId: 'active', cwd: sandbox }))
    .join('\n')
  expect(withoutIds(parseClaudeHistory(content, 'active', sandbox).messages)).toEqual([
    { role: 'user', text: '/compact', timestampMs: Date.parse(started) },
    { role: 'compaction', text: '', timestampMs: Date.parse(timestamp) },
  ])
})

test('Claude keeps the compaction time of the main conversation only', () => {
  const boundary = {
    type: 'system',
    subtype: 'compact_boundary',
    sessionId: 'active',
    timestamp: '2026-01-01T00:00:00Z',
  }
  const rows = [boundary, { ...boundary, isSidechain: true, timestamp: '2026-01-02T00:00:00Z' }]
  const summary = {
    type: 'user',
    sessionId: 'active',
    cwd: '/test/repo',
    isCompactSummary: true,
    message: { role: 'user', content: 'summary' },
  }
  const history = parseClaudeHistory(
    [...rows, summary].map((row) => JSON.stringify(row)).join('\n'),
    'active',
    '/test/repo',
  )
  expect(withoutIds(history.messages)).toEqual([
    { role: 'compaction', text: '', timestampMs: Date.parse(boundary.timestamp) },
  ])
})

test('Claude context tokens follow the latest main reply and reset on compaction', () => {
  const reply = (input: number) => ({
    type: 'assistant',
    sessionId: 'active',
    cwd: '/test/repo',
    timestamp: '2026-01-01T00:00:00Z',
    message: {
      role: 'assistant',
      content: 'ok',
      usage: { input_tokens: input, cache_creation_input_tokens: 20, cache_read_input_tokens: 300 },
    },
  })
  const boundary = { type: 'system', subtype: 'compact_boundary', sessionId: 'active' }
  const parse = (rows: object[]) =>
    parseClaudeHistory(rows.map((row) => JSON.stringify(row)).join('\n'), 'active', '/test/repo')
      .contextTokens
  expect(parse([reply(1), { ...reply(9000), isSidechain: true }, reply(5)])).toBe(325)
  expect(parse([reply(5), boundary])).toBeNull()
  const failure = reply(0)
  const synthetic = { ...failure, message: { ...failure.message, model: '<synthetic>' } }
  expect(parse([reply(5), synthetic])).toBe(325)
})

test('Claude context follows the transcript and marks compaction only after a completed turn', () => {
  const started = { window: 1000000, compactAt: 967000 }
  const completed = { tokens: 100, window: 1000000, compactAt: 367000 }
  expect(claudeContext(null, started)).toStrictEqual({ tokens: null, window: 1000000 })
  expect(claudeContext(325, started)).toStrictEqual({ tokens: 325, window: 1000000 })
  expect(claudeContext(325, completed)).toStrictEqual({ ...completed, tokens: 325 })
  expect(claudeContext(null, completed)).toStrictEqual({ tokens: null, window: 1000000 })
  expect(claudeContext(325, null)).toBeNull()
})

test('Claude threads list the latest conversations and follow messages added later', async () => {
  const dir = await mkdtemp(tmpdir() + '/hwcx-claude-threads-')
  const startMs = Date.parse('2026-01-01T00:00:00Z')
  const ids = Array.from({ length: maxThreads + 1 }, () => crypto.randomUUID())
  const add = async (index: number, atMs: number) => {
    const path = dir + '/' + ids[index] + '.jsonl'
    const row = {
      type: 'user',
      cwd: sandbox,
      sessionId: ids[index],
      message: { role: 'user', content: 'message ' + index },
      timestamp: new Date(atMs).toISOString(),
    }
    await appendFile(path, JSON.stringify(row) + '\n')
    await utimes(path, atMs / 1000, atMs / 1000)
  }
  try {
    for (const index of ids.keys()) await add(index, startMs + index * 1000)
    const listed = await listThreadsIn(dir, sandbox)
    expect(listed.map((thread) => thread.id)).toEqual(ids.slice(1).reverse())
    expect(await listThreadsIn(dir, sandbox)).toEqual(listed)
    expect(await listThreadsIn(dir, '/test-repo')).toEqual([])

    await add(0, startMs + 60_000)
    const reply = {
      type: 'assistant',
      cwd: sandbox,
      sessionId: ids[0],
      message: { role: 'assistant', content: '**done**' },
      timestamp: new Date(startMs + 61_000).toISOString(),
    }
    await appendFile(dir + '/' + ids[0] + '.jsonl', JSON.stringify(reply) + '\n')
    const [latest] = await listThreadsIn(dir, sandbox)
    expect(latest).toMatchObject({
      id: ids[0],
      turns: 2,
      updatedAt: startMs / 1000 + 61,
      lastReply: 'done',
    })
  } finally {
    await rm(dir, { recursive: true })
  }
})

test('Claude measures a Bash tool call from its call to its result', () => {
  const row = (role: string, timestamp: string, content: unknown) =>
    JSON.stringify({
      type: role,
      cwd: sandbox,
      sessionId: 'active',
      timestamp,
      message: { role, content },
    })
  const history = [
    row('assistant', '2026-01-01T00:00:01Z', [
      { type: 'tool_use', id: 'one', name: 'Bash', input: { command: 'sleep 3' } },
    ]),
    row('user', '2026-01-01T00:00:04.500Z', [
      { type: 'tool_result', tool_use_id: 'one', content: '' },
    ]),
  ]
  expect(parseClaudeHistory(history.join('\n'), 'active', sandbox).messages[0]?.durationMs).toBe(
    3500,
  )
})

test('Claude compact commands are user messages even before completion and after automatic boundaries', () => {
  const command = {
    type: 'user',
    sessionId: 'active',
    cwd: sandbox,
    timestamp: '2026-01-01T00:00:01Z',
    message: {
      role: 'user',
      content:
        '<command-name>/compact</command-name><command-message>compact</command-message><command-args></command-args>',
    },
  }
  const boundary = {
    type: 'system',
    sessionId: 'active',
    subtype: 'compact_boundary',
    timestamp: '2026-01-01T00:00:02Z',
    compactMetadata: { trigger: 'auto' },
  }
  const roles = (rows: unknown[]) =>
    parseClaudeHistory(
      rows.map((row) => JSON.stringify(row)).join('\n'),
      'active',
      sandbox,
    ).messages.map((m) => m.role)
  expect(roles([command])).toEqual(['user'])
  expect(roles([boundary, command])).toEqual(['compaction', 'user'])
  expect(roles([{ ...boundary, compactMetadata: { trigger: 'manual' } }, command])).toEqual([
    'user',
    'compaction',
  ])
  expect(roles([command, boundary])).toEqual(['user', 'compaction'])
})

test('Claude records a rejected repeat compaction without a success divider', () => {
  const rows = [
    {
      type: 'user',
      message: {
        role: 'user',
        content:
          '<command-name>/compact</command-name><command-message>compact</command-message><command-args></command-args>',
      },
    },
    {
      type: 'system',
      subtype: 'local_command',
      commandRun: { command: 'compact', args: '' },
      content: '<local-command-stdout>Not enough messages to compact.</local-command-stdout>',
    },
  ]
  const content = rows
    .map((row) => JSON.stringify({ ...row, cwd: sandbox, sessionId: 'active' }))
    .join('\n')
  expect(withoutIds(parseClaudeHistory(content, 'active', sandbox).messages)).toEqual([
    {
      role: 'user',
      text: '/compact',
      timestampMs: null,
      turnEndStatus: 'failed',
      failureReason: expect.any(String),
    },
  ])
})

test('a Claude reply that is an API error ends the turn as failed', () => {
  const reply = (text: string, isApiErrorMessage?: boolean) =>
    JSON.stringify({
      type: 'assistant',
      cwd: sandbox,
      sessionId: 'active',
      isApiErrorMessage,
      message: { role: 'assistant', content: [{ type: 'text', text }] },
    })
  const content = [reply('working on it'), reply('API Error: 500', true)].join('\n')
  expect(
    parseClaudeHistory(content, 'active', sandbox).messages.map((m) => [m.text, m.turnEndStatus]),
  ).toEqual([
    ['working on it', undefined],
    ['API Error: 500', 'failed'],
  ])
})

test('Claude title is the latest ai-title, even when it is far from the end', async () => {
  const dir = await mkdtemp(tmpdir() + '/hwcx-claude-title-')
  try {
    const path = dir + '/session.jsonl'
    const title = (aiTitle: string) => JSON.stringify({ type: 'ai-title', aiTitle }) + '\n'
    expect(await readClaudeTitle(path)).toBeNull()
    await appendFile(path, JSON.stringify({ type: 'user' }) + '\n')
    expect(await readClaudeTitle(path)).toBeNull()
    await appendFile(path, title('First') + title('Second'))
    expect(await readClaudeTitle(path)).toBe('Second')
    await appendFile(
      path,
      JSON.stringify({ type: 'assistant', text: 'x'.repeat(300 * 1024) }) + '\n',
    )
    expect(await readClaudeTitle(path)).toBe('Second')
    expect(await readClaudeTitle(dir + '/../' + dir.split('/').at(-1) + '/session.jsonl')).toBe(
      'Second',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
