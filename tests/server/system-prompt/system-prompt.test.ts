import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, rmSync } from 'node:fs'
import { createApi } from '../../../src/server/api'
import { launchedAgySystemPrompt, messagingOptions } from '../../../src/server/messaging/config'
import { findTarget, savedAgents } from '../../../src/server/projects/agents'
import { parseClaudeSystemPrompt } from '../../../src/server/providers/claude'
import { parseCodexSystemPrompt } from '../../../src/server/providers/codex'
import { matchesCommand, prepareCommand } from '../../../src/server/providers/commands'
import { describeEnvironment } from '../../../src/server/runtime/runtime'
import { writeSettings } from '../../../src/server/settings'
import {
  readSystemPrompt,
  splitSystemPromptArgs,
  systemPromptOutdated,
  taggedSystemPrompt,
  writeSystemPromptSettings,
} from '../../../src/server/system-prompt/system-prompt'
import { defaultSystemPrompt, maxSystemPromptLength } from '../../../src/shared/system-prompt'
import { createSandbox, submit } from '../../helpers'

const dir = await createSandbox()
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const prompt = '- 日本語で "答える"\n\\n はそのまま'
const lines = (...rows: object[]) => rows.map((row) => JSON.stringify(row)).join('\n') + '\n'

test('the prompt is one launch setting and terminals stay recognized after it changes', async () => {
  const thread = '00000000-0000-4000-8000-000000000003'
  for (const cli of ['claude', 'codex'] as const) {
    const agent = { id: 'test', cwd: '/tmp', name: 'test', cli }
    const plain = await prepareCommand(agent, thread)
    const command = await prepareCommand(agent, thread, [], prompt)
    expect(splitSystemPromptArgs(command)).toEqual({ launchedPrompt: prompt, otherArgs: plain })
    expect(splitSystemPromptArgs(plain)).toEqual({ launchedPrompt: '', otherArgs: plain })
    expect(matchesCommand(agent, command)).toBe(true)
    expect(matchesCommand(agent, plain)).toBe(true)
    expect(matchesCommand({ ...agent, model: 'other' }, command)).toBe(false)
  }
  const codex = await prepareCommand(
    { id: 'test', cwd: '/tmp', name: 'test', cli: 'codex' },
    undefined,
    [],
    prompt,
  )
  const setting = codex.find((arg) => arg.startsWith('developer_instructions='))!
  expect(Bun.TOML.parse(setting)).toEqual({ developer_instructions: taggedSystemPrompt(prompt) })
})

test('the conversation record decides whether the prompt is outdated', () => {
  expect(systemPromptOutdated('new', 'new', 'new')).toBeUndefined()
  expect(systemPromptOutdated('new', 'new', undefined)).toBeUndefined()
  expect(systemPromptOutdated('new', 'old', undefined)).toBe('terminal')
  expect(systemPromptOutdated('new', 'old', 'old')).toBe('terminal')
  expect(systemPromptOutdated('new', 'new', 'old')).toBe('conversation')
  expect(systemPromptOutdated('new', 'new', '')).toBe('conversation')
  expect(systemPromptOutdated('', '', 'old')).toBe('conversation')
})

test('Claude Code uses the last recorded prompt until the conversation is compacted', () => {
  const snapshot = (text: string, extra = {}) => ({
    type: 'attachment',
    attachment: { type: 'prompt_snapshot', systemPrompt: ['base', taggedSystemPrompt(text)] },
    ...extra,
  })
  const boundary = { type: 'system', subtype: 'compact_boundary' }
  expect(parseClaudeSystemPrompt('')).toBeUndefined()
  expect(parseClaudeSystemPrompt(lines(snapshot('')))).toBe('')
  expect(
    parseClaudeSystemPrompt(lines(snapshot(prompt), snapshot('x', { isSidechain: true }))),
  ).toBe(prompt)
  expect(parseClaudeSystemPrompt(lines(snapshot('old'), boundary))).toBeUndefined()
  expect(parseClaudeSystemPrompt(lines(snapshot('old'), boundary, snapshot('new')))).toBe('new')
})

test('Codex keeps the first prompt until the conversation is compacted', () => {
  const developer = (...texts: string[]) => ({
    type: 'message',
    role: 'developer',
    content: texts.map((text) => ({ type: 'input_text', text })),
  })
  const item = (payload: object) => ({ type: 'response_item', payload })
  const compacted = (...history: object[]) => ({
    type: 'compacted',
    payload: { replacement_history: history },
  })
  const started = item(developer(taggedSystemPrompt(prompt), '<permissions>'))
  expect(parseCodexSystemPrompt(lines({ type: 'session_meta', payload: {} }))).toBeUndefined()
  expect(parseCodexSystemPrompt(lines(item(developer('<permissions>'))))).toBe('')
  expect(parseCodexSystemPrompt(lines(started, item(developer('<skills>'))))).toBe(prompt)
  expect(
    parseCodexSystemPrompt(lines(started, compacted(developer(taggedSystemPrompt('new'))))),
  ).toBe('new')
  expect(parseCodexSystemPrompt(lines(started, compacted(developer('<permissions>'))))).toBe('')
})

test('saving validates the text and leaves Antigravity rules unchanged until the next launch', async () => {
  const id = 'e'.repeat(24)
  writeSettings(
    dir + '/agents.json',
    savedAgents(dir).map((agent) => (agent.id === 'agy' ? { ...agent, id } : agent)),
  )
  const app = createApi(dir, { env: {} })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const save = (text: unknown) =>
    app.request('/system-prompt', {
      method: 'PUT',
      headers: { cookie, origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, includeEnvironment: true }),
    })

  mkdirSync(dir + '/messaging', { recursive: true })
  writeSystemPromptSettings(dir, { text: '', includeEnvironment: true })
  const launch = () => messagingOptions(findTarget(dir, id)!, true, dir, {})
  expect(launchedAgySystemPrompt(id, dir)).toBe('')
  const [, workspace] = launch()
  const rules = Bun.file(workspace + '/.agents/plugins/hwcx/rules/AGENTS.md')
  const withoutPrompt = await rules.text()

  expect(await (await save(' ' + prompt.replaceAll('\n', '\r\n') + '\n')).json()).toEqual({
    text: prompt,
    includeEnvironment: true,
  })
  expect(readSystemPrompt(dir, {})).toBe(prompt)
  expect(await rules.text()).toBe(withoutPrompt)
  expect(launchedAgySystemPrompt(id, dir)).toBe('')
  launch()
  expect(await rules.text()).toBe(withoutPrompt + '\n' + taggedSystemPrompt(prompt) + '\n')
  expect(launchedAgySystemPrompt(id, dir)).toBe(prompt)

  for (const invalid of [1, 'a'.repeat(maxSystemPromptLength + 1), 'a\0b'])
    expect((await save(invalid)).status).toBe(400)
  expect(readSystemPrompt(dir, {})).toBe(prompt)

  expect((await save('')).status).toBe(200)
  expect(launchedAgySystemPrompt(id, dir)).toBe(prompt)
  launch()
  expect(await rules.text()).toBe(withoutPrompt)
})

test('the environment follows the prompt by default, only on a server', async () => {
  const dir = await createSandbox()
  const server = { HWCX_SERVER: '1' }
  try {
    expect(readSystemPrompt(dir, server)).toBe(defaultSystemPrompt + '\n\n' + describeEnvironment())
    expect(readSystemPrompt(dir, {})).toBe(defaultSystemPrompt)
    writeSystemPromptSettings(dir, { text: '', includeEnvironment: true })
    expect(readSystemPrompt(dir, server)).toBe(describeEnvironment())
    expect(readSystemPrompt(dir, {})).toBe('')
    writeSystemPromptSettings(dir, { text: prompt, includeEnvironment: true })
    expect(readSystemPrompt(dir, server)).toBe(prompt + '\n\n' + describeEnvironment())
    expect(readSystemPrompt(dir, {})).toBe(prompt)
    writeSystemPromptSettings(dir, { text: prompt, includeEnvironment: false })
    expect(readSystemPrompt(dir, server)).toBe(prompt)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
