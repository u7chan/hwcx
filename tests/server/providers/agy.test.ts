import { Database } from 'bun:sqlite'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { parseModelInfo } from '../../../src/server/providers/model-info'
import { expect, test } from 'bun:test'
import { withoutIds } from '../../helpers'
import {
  agyContext,
  agyModel,
  agySessionFromTitle,
  agyTitleOptions,
  agyThreadStats,
  insertByTime,
  listIsolatedAgyThreads,
  parseAgyHistory,
  parseAgyThreads,
  parseAgyUserShellCommands,
  readAgyHistory,
  agyTitle,
} from '../../../src/server/providers/agy'

function agyHomeAt(root: string) {
  return { root, rootSeenByCli: root, imageSource: 'agy' }
}

function parseAgyMessages(content: string, id = '') {
  return parseAgyHistory(content, id).messages
}

test('Antigravity waits for fresh response usage after a completed checkpoint', () => {
  const reply = { type: 'PLANNER_RESPONSE', source: 'MODEL', input_tokens: 100 }
  const checkpoint = { type: 'CHECKPOINT', source: 'SYSTEM', status: 'DONE', input_tokens: 120 }
  const rows: object[] = [reply, { ...checkpoint, status: 'FAILED' }]
  const transcript = () => rows.map((row) => JSON.stringify(row)).join('\n')
  expect(parseAgyHistory(transcript())).toMatchObject({ contextTokens: 100, contextPending: false })
  rows.push(checkpoint, { type: 'USER_INPUT' })
  expect(parseAgyHistory(transcript()).contextPending).toBe(true)
  expect(agyThreadStats(transcript()).contextTokens).toBeNull()
  rows.push({ ...reply, input_tokens: 10, cache_read_tokens: 15 })
  expect(parseAgyHistory(transcript())).toMatchObject({ contextTokens: 25, contextPending: false })
})

const sandbox = '/test/repo'

test('Antigravity displays user requests and Markdown without metadata or tool output', () => {
  const created_at = '2026-01-01T12:00:00Z'
  const timestampMs = Date.parse(created_at)
  const transcript = [
    {
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      content: '<USER_REQUEST>\nfirst\nsecond\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nextra',
    },
    { type: 'TOOL_RESULT', source: 'MODEL', content: 'tool output' },
    { type: 'PLANNER_RESPONSE', source: 'MODEL', content: '**answer**' },
  ].map((row) => JSON.stringify({ ...row, created_at }))
  expect(withoutIds(parseAgyMessages([...transcript, '{"partial"'].join('\n')))).toEqual([
    { role: 'user', text: 'first\nsecond', timestampMs },
    { role: 'assistant', text: '**answer**', timestampMs },
  ])
})

test('Antigravity shows only completed checkpoints for manual and automatic compaction', () => {
  const created_at = '2026-01-01T12:00:00Z'
  const checkpoint = { type: 'CHECKPOINT', source: 'SYSTEM', status: 'DONE', created_at }
  const rows = [
    {
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      content: '<USER_REQUEST>\n/compact\n</USER_REQUEST>',
    },
    { ...checkpoint, status: 'RUNNING' },
    checkpoint,
    { type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'reply' },
    checkpoint,
    { ...checkpoint, status: 'FAILED' },
  ]
  const messages = parseAgyMessages(rows.map((row) => JSON.stringify(row)).join('\n'))
  const divider = { role: 'compaction', text: '', timestampMs: Date.parse(created_at) } as const
  expect(withoutIds(messages)).toEqual([
    { role: 'user', text: '/compact', timestampMs: null },
    divider,
    { role: 'assistant', text: 'reply', timestampMs: null },
    divider,
  ])
})

test('Antigravity lists sandbox threads by last prompt with the first prompt as title', () => {
  const id = crypto.randomUUID()
  const other = crypto.randomUUID()
  const row = { workspace: sandbox, conversationId: id, display: 'first', timestamp: 1000 }
  const history = [
    row,
    { ...row, conversationId: other, timestamp: 2000 },
    { ...row, display: 'last', timestamp: 3000 },
    { ...row, conversationId: other, type: 'slash_command', display: '/new', timestamp: 4000 },
    { ...row, workspace: '/elsewhere', conversationId: crypto.randomUUID() },
    { ...row, conversationId: 'invalid' },
  ]
    .map((item) => JSON.stringify(item))
    .join('\n')
  expect(parseAgyThreads(history, sandbox)).toEqual([
    { id, title: 'first', updatedAt: 3 },
    { id: other, title: 'first', updatedAt: 2 },
  ])
})

test('Antigravity keeps conversations that start with a skill but not switches between them', () => {
  const started = crypto.randomUUID()
  const row = { workspace: sandbox, type: 'slash_command', timestamp: 1000 }
  const history = [
    { ...row, conversationId: started, display: '/new' },
    { ...row, conversationId: started, display: '/review src', timestamp: 2000 },
    { workspace: sandbox, conversationId: started, display: 'thanks', timestamp: 3000 },
    ...['/new', '/clear', '/resume'].map((display) => ({
      ...row,
      conversationId: crypto.randomUUID(),
      display,
    })),
  ]
  expect(parseAgyThreads(history.map((item) => JSON.stringify(item)).join('\n'), sandbox)).toEqual([
    { id: started, title: undefined, updatedAt: 3 },
  ])
})

test('Antigravity reports usage against auto-compaction separately from raw capacity', () => {
  const id = crypto.randomUUID()
  const title = `agy ${id} 17719 1048576 3.4607421875`
  expect(agyContext(title, id)).toEqual({
    tokens: 17719,
    window: 1048576,
    compactPercent: 3.4607421875,
  })
  expect(agyContext(title, crypto.randomUUID())).toBeNull()
  expect(agyContext(`agy ${id} 0 0 0`, id)).toBeNull()
  expect(agyContext(`agy ${id} 0 1048576 0`, id)).toEqual({
    tokens: 0,
    window: 1048576,
    compactPercent: 0,
  })
  expect(agyContext(`agy ${id} 1 100 NaN`, id)).toBeNull()
  expect(agyContext('Antigravity', id)).toBeNull()
})

test('Antigravity shows MCP tool calls with arguments and results, except the built-in server', () => {
  const call = (server: string) => ({
    name: 'call_mcp_tool',
    args: { ServerName: `"${server}"`, ToolName: '"divide"', Arguments: '{"a":1,"b":0}' },
  })
  const messages = parseAgyMessages(
    [
      {
        type: 'PLANNER_RESPONSE',
        source: 'MODEL',
        tool_calls: [call('hwcx_hwcx'), call('hwcx_demo-calc'), call('other')],
      },
      { type: 'GENERIC', source: 'MODEL', status: 'DONE', content: 'sent' },
      { type: 'GENERIC', source: 'MODEL', status: 'ERROR', content: 'zero' },
      { type: 'GENERIC', source: 'MODEL', status: 'DONE', content: 'ok' },
    ]
      .map((row) => JSON.stringify(row))
      .join('\n'),
  )
  expect(withoutIds(messages)).toEqual([
    {
      role: 'command',
      text: '{"a":1,"b":0}',
      mcpTool: { server: 'demo-calc', name: 'divide' },
      ranBy: 'agent',
      output: 'zero',
      commandFailed: true,
      timestampMs: null,
    },
    {
      role: 'command',
      text: '{"a":1,"b":0}',
      mcpTool: { server: 'other', name: 'divide' },
      ranBy: 'agent',
      output: 'ok',
      timestampMs: null,
    },
  ])
})

test('Antigravity shows run_command calls with output and user shell commands by time', () => {
  const created_at = '2026-01-01T12:00:00Z'
  const timestampMs = Date.parse(created_at)
  const call = (name: string, args: object) => ({ name, args })
  const transcript = [
    {
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      content: '<USER_REQUEST>\nrun\n</USER_REQUEST>',
    },
    {
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      tool_calls: [
        call('read_file', { Path: '"a.txt"' }),
        call('run_command', {
          CommandLine: '"echo done | wc -c"',
          toolSummary: '"Count characters"',
        }),
      ],
    },
    { type: 'GENERIC', source: 'MODEL', content: 'file contents' },
    {
      type: 'GENERIC',
      source: 'MODEL',
      content:
        'Created At: x\nCompleted At: y\nCommand exited with code 0.\n\nCommand output:\n5\r\n',
    },
    { type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'ok' },
  ].map((row) => JSON.stringify({ ...row, created_at }))
  const messages = parseAgyMessages(transcript.join('\n'))
  expect(parseAgyMessages(transcript.join('\n').replace('code 0.', 'code 1.'))[1]).toMatchObject({
    exitCode: 1,
    commandFailed: true,
  })
  expect(
    parseAgyMessages(
      transcript
        .join('\n')
        .replace('Created At: x', 'Created At: 2026-01-01T21:00:00+09:00')
        .replace('Completed At: y', 'Completed At: 2026-01-01T21:00:12+09:00'),
    )[1]?.durationMs,
  ).toBe(12000)
  expect(withoutIds(messages)).toEqual([
    { role: 'user', text: 'run', timestampMs },
    {
      role: 'command',
      text: 'echo done | wc -c',
      ranBy: 'agent',
      description: 'Count characters',
      exitCode: 0,
      output: '5\n',
      timestampMs,
    },
    { role: 'assistant', text: 'ok', timestampMs },
  ])
  const id = crypto.randomUUID()
  const shell = { display: 'ls -la', workspace: sandbox, type: 'shell' }
  const history = [
    { ...shell, timestamp: timestampMs - 1 },
    { ...shell, conversationId: id, timestamp: timestampMs - 1 },
    { ...shell, conversationId: crypto.randomUUID(), timestamp: timestampMs - 1 },
    { display: 'run', workspace: sandbox, conversationId: id, timestamp: timestampMs },
  ]
    .map((row) => JSON.stringify(row))
    .join('\n')
  const commands = parseAgyUserShellCommands(history, id)
  expect(commands).toEqual([
    {
      id: `shell-${commands[0]!.timestampMs}`,
      role: 'command',
      text: 'ls -la',
      ranBy: 'user',
      outputUnrecorded: true,
      timestampMs: timestampMs - 1,
    },
  ])
  expect(insertByTime(messages, commands).map((message) => message.text)).toEqual([
    'ls -la',
    'run',
    'echo done | wc -c',
    'ok',
  ])
})

test('Antigravity attaches each generated image once to the reply that follows it', () => {
  const id = crypto.randomUUID()
  const created_at = '2026-01-01T12:00:00Z'
  const timestampMs = Date.parse(created_at)
  const path = (name: string, threadId = id) =>
    `/home/me/.gemini/antigravity-cli/brain/${threadId}/${name}`
  const url = (name: string) => `/api/conversation/generated-images/agy/${id}/${name}`
  const request = (text: string) => ({
    type: 'USER_INPUT',
    source: 'USER_EXPLICIT',
    content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>`,
  })
  const reply = (content: string) => ({ type: 'PLANNER_RESPONSE', source: 'MODEL', content })
  const transcript = [
    request('cat ' + path('mine.png')),
    reply('generating'),
    {
      type: 'SYSTEM_MESSAGE',
      source: 'SYSTEM',
      content: `content=${path('cat_1.jpg')}\nShows a cat`,
    },
    reply(`[cat_1.jpg](file://${path('cat_1.jpg')})`),
    reply(`${path('cat_1.jpg')} ${path('scratch/e2e.png')} ${path('x.png', crypto.randomUUID())}`),
    request('dog'),
    {
      type: 'GENERIC',
      source: 'MODEL',
      content: `Generated image is saved at ${path('dog_2.jpg')}.`,
    },
  ]
  const parse = (rows: object[]) =>
    parseAgyMessages(rows.map((row) => JSON.stringify({ ...row, created_at })).join('\n'), id)
  const images = (rows: object[]) => parse(rows).map((message) => message.images)
  const cat = [undefined, undefined, [url('cat_1.jpg')], undefined, undefined]
  expect(images(transcript)).toEqual([...cat, [url('dog_2.jpg')]])
  expect(parse(transcript).at(-1)).toEqual({
    id: `images-${url('dog_2.jpg')}`,
    role: 'assistant',
    text: '',
    images: [url('dog_2.jpg')],
    timestampMs,
  })
  expect(images([...transcript, reply('done')])).toEqual([...cat, [url('dog_2.jpg')]])
  expect(images([...transcript, request('next')])).toEqual([...cat, [url('dog_2.jpg')], undefined])
})

test('Antigravity thread stats count explicit user inputs and the latest input tokens and reply', () => {
  const rows = [
    {
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      content: '<USER_REQUEST>\nhi\n</USER_REQUEST>',
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      content: '**done**',
      input_tokens: 10,
      cache_read_tokens: 90,
    },
    { type: 'PLANNER_RESPONSE', source: 'MODEL', input_tokens: 20, cache_read_tokens: 180 },
  ]
  expect(agyThreadStats(rows.map((row) => JSON.stringify(row)).join('\n'))).toEqual({
    firstPrompt: expect.any(String),
    turns: 1,
    contextTokens: 200,
    lastReply: 'done',
  })
})

test('Antigravity title carries the selected model and context without a status line', async () => {
  const id = crypto.randomUUID()
  const input = JSON.stringify({
    conversation_id: id,
    context_window: { total_input_tokens: 8, context_window_size: 100, used_percentage: 10 },
    model: {
      id: 'Gemini 4 Hydrogen (Low)',
      display_name: 'Gemini 4 Hydrogen (Low)',
      effort: 'low',
    },
  })
  const command = JSON.parse(agyTitleOptions()[1]).title.command
  const title = (await Bun.$`printf %s ${input} | sh -c ${command}`.quiet().text()).trim()
  const selection = agyModel(title, id)
  expect(parseModelInfo('agy', '', selection)).toMatchObject({
    model: 'Gemini 4 Hydrogen',
    id: 'gemini-4-hydrogen',
    effort: 'low',
  })
  expect(parseModelInfo('agy', 'plan · Gemini 4 Hydrogen · high', selection)).toMatchObject({
    permissionMode: 'plan',
    effort: 'low',
  })
  expect(agyContext(title, id)).toEqual({ tokens: 8, window: 100, compactPercent: 10 })
  expect(agyModel(title, crypto.randomUUID())).toBeUndefined()
  expect(agyModel(title.replace(id, ''), id)).toEqual(selection)
})

test('Antigravity keeps fixed-effort models and ignores incomplete titles', () => {
  const id = crypto.randomUUID()
  const prefix = `agy ${id} 0 0 0`
  const fixed = agyModel(prefix + ' ["Gemini 4 Neon",null]', id)
  expect(fixed?.displayName).toBe('Gemini 4 Neon')
  expect(fixed?.effort).toBeUndefined()
  expect(agyModel(prefix + ' ["Claude Sonnet 5.5 (Low)","low"]', id)).toEqual({
    model: 'claude-sonnet-5-5',
    displayName: 'Claude Sonnet 5.5',
    effort: 'low',
  })
  for (const suffix of ['', ' [null,null]', ' ["Gemini', ' [invalid]']) {
    expect(agyModel(prefix + suffix, id)).toBeUndefined()
  }
})

test('The conversation of an isolated Antigravity comes from its title', () => {
  const id = crypto.randomUUID()
  expect(agySessionFromTitle(`agy ${id} 0 1048576 0 ["Gemini 4 Neon",null]`)).toBe(id)
  for (const title of ['', 'agy  0 0 0 [null,null]', 'agy ../../x 0 0 0', id])
    expect(agySessionFromTitle(title)).toBeUndefined()
})

test('Antigravity history prefers transcript_full.jsonl over truncated transcript.jsonl', async () => {
  const dir = await mkdtemp(tmpdir() + '/hwcx-agy-')
  try {
    const id = crypto.randomUUID()
    const logsDir = dir + '/.gemini/antigravity-cli/brain/' + id + '/.system_generated/logs'
    await mkdir(logsDir, { recursive: true })
    const format = (prompt: string, reply: string) =>
      [
        {
          type: 'USER_INPUT',
          source: 'USER_EXPLICIT',
          content: `<USER_REQUEST>\n${prompt}\n</USER_REQUEST>`,
        },
        { type: 'PLANNER_RESPONSE', source: 'MODEL', content: reply },
      ]
        .map((row) => JSON.stringify(row))
        .join('\n')
    const readTexts = async () =>
      (await readAgyHistory(id, null, agyHomeAt(dir))).messages.map((message) => message.text)
    await Bun.write(
      logsDir + '/transcript.jsonl',
      format('質問\n<truncated 10 bytes>\n末尾', '回答\n<truncated 20 bytes>\n末尾'),
    )
    await Bun.write(logsDir + '/transcript_full.jsonl', format('質問の全文', '回答の全文'))
    expect(await readTexts()).toEqual(['質問の全文', '回答の全文'])
    await rm(logsDir + '/transcript_full.jsonl')
    expect(await readTexts()).toEqual([
      '質問\n<truncated 10 bytes>\n末尾',
      '回答\n<truncated 20 bytes>\n末尾',
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('Isolated Antigravity lists conversations started from a task, without subagents', async () => {
  const dir = await mkdtemp(tmpdir() + '/hwcx-agy-threads-')
  const agyDir = dir + '/.gemini/antigravity-cli'
  const [older, newer, subagent, unused] = Array.from({ length: 4 }, () => crypto.randomUUID())
  try {
    await mkdir(agyDir, { recursive: true })
    const db = new Database(agyDir + '/conversation_summaries.db')
    db.run(
      'create table conversation_summaries (conversation_id text, parent_conversation_id text, step_count integer, last_modified_time datetime)',
    )
    for (const [id, parent, steps, day] of [
      [older, '', 3, '01'],
      [newer, '', 3, '02'],
      [subagent, newer, 3, '03'],
      [unused, '', 0, '04'],
    ])
      db.run('insert into conversation_summaries values (?, ?, ?, ?)', [
        id!,
        parent!,
        steps!,
        `2026-01-${day} 00:00:00.123456789+00:00`,
      ])
    db.close()
    for (const id of [older, newer, subagent])
      await Bun.write(
        `${agyDir}/brain/${id}/.system_generated/logs/transcript.jsonl`,
        JSON.stringify({
          type: 'USER_INPUT',
          source: 'USER_EXPLICIT',
          content: `<USER_REQUEST>\nBuild ${id}\n</USER_REQUEST>`,
        }),
      )
    expect(await listIsolatedAgyThreads(agyHomeAt(dir))).toMatchObject([
      { id: newer, title: 'Build ' + newer, updatedAt: Date.UTC(2026, 0, 2) / 1000 + 0.123 },
      { id: older, title: 'Build ' + older, turns: 1 },
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('Antigravity reads the conversation title from conversation_summaries.db', async () => {
  const dir = await mkdtemp(tmpdir() + '/hwcx-agy-title-')
  const home = agyHomeAt(dir)
  const id = crypto.randomUUID()
  const untitled = crypto.randomUUID()
  let db: Database | undefined
  try {
    expect(await agyTitle(id, home)).toBeNull()
    expect(await agyTitle('not-a-uuid', home)).toBeNull()
    await mkdir(dir + '/.gemini/antigravity-cli', { recursive: true })
    db = new Database(dir + '/.gemini/antigravity-cli/conversation_summaries.db')
    db.run(
      'create table conversation_summaries (conversation_id text primary key, title text not null default "", preview text not null default "")',
    )
    db.run('insert into conversation_summaries values (?, ?, ?)', [untitled, '  ', '最初の質問'])
    expect(await agyTitle(id, home)).toBeNull()
    expect(await agyTitle(untitled, home)).toBeNull()
    db.run('insert into conversation_summaries values (?, ?, ?)', [
      id,
      ' 要約タイトル ',
      '最初の質問',
    ])
    expect(await agyTitle(id, home)).toBe('要約タイトル')
    db.run('update conversation_summaries set title = ? where conversation_id = ?', ['更新後', id])
    expect(await agyTitle(id, home)).toBe('更新後')
  } finally {
    db?.close()
    await rm(dir, { recursive: true, force: true })
  }
})
