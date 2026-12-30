import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { defaultAppSettings } from '../../../src/shared/app-settings'
import { permissionModes, type Provider } from '../../../src/shared/project'
import { messagingOptions } from '../../../src/server/messaging/config'
import { agyTitleOptions } from '../../../src/server/providers/agy'
import { contextDir } from '../../../src/server/providers/claude'
import { expect, test } from 'bun:test'
import {
  agyModels,
  claudeModels,
  codexModels,
  createCatalog,
} from '../../../src/server/providers/models'
import {
  launchCommand,
  matchesCommand,
  prepareCommand,
} from '../../../src/server/providers/commands'

const target = { id: 'test', cwd: '/tmp', name: 'test' }

test('AGY groups and orders variants and launches the selected slug', () => {
  const models = agyModels(
    'gemini-4-high\tGemini 4 (High)\ngemini-4-low\tGemini 4 (Low)\ngemini-5\tGemini 5',
  )
  expect(models[0]?.efforts).toEqual(['low', 'high'])
  expect(models[1]?.efforts).toEqual([])
  expect(launchCommand({ ...target, cli: 'agy', model: 'gemini', effort: 'low' })).toEqual([
    'agy',
    '--model',
    'gemini-low',
  ])
})

test('AGY offers numbered Gemini models, Helium and Claude', () => {
  const models = agyModels(
    'gemini-4-neon-low\tGemini 4 Neon (Low)\ngemini-helium-high\tGemini Helium (High)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)',
  )
  expect(models.map((m) => m.id)).toEqual(['gemini-4-neon', 'gemini-helium', 'claude-opus-5-5'])
  expect(models[1]?.efforts).toEqual(['high'])
  expect(launchCommand({ ...target, cli: 'agy', model: models[1]!.id, effort: 'high' })).toEqual([
    'agy',
    '--model',
    'gemini-helium-high',
  ])
  expect(launchCommand({ ...target, cli: 'agy', model: models[2]!.id, effort: 'low' })).toEqual([
    'agy',
    '--model',
    'claude-opus-5-5-low',
  ])
})

test('Codex preserves catalog order of levels and uses the chosen level', () => {
  const [model] = codexModels(
    JSON.stringify({
      models: [
        {
          slug: 'test',
          display_name: 'Test',
          visibility: 'list',
          default_reasoning_level: 'low',
          supported_reasoning_levels: [{ effort: 'low' }, { effort: 'ultra' }],
        },
        { visibility: 'hide' },
      ],
    }),
  )
  expect(model?.efforts).toEqual(['low', 'ultra'])
  expect(launchCommand({ ...target, cli: 'codex', model: model?.id, effort: 'ultra' })).toContain(
    'model_reasoning_effort="ultra"',
  )
})
test('Codex offers the newest model of each family by display name in catalog order', () => {
  const model = (slug: string, display_name: string) => ({
    slug,
    display_name,
    visibility: 'list',
    default_reasoning_level: 'low',
    supported_reasoning_levels: [],
  })
  const models = codexModels(
    JSON.stringify({
      models: [
        model('gpt-6.3-astra', 'GPT-6.3-Astra'),
        model('gpt-6.2-sol', 'GPT-6.2-Sol'),
        model('gpt-6.2-astra', 'GPT-6.2-Astra'),
        model('gpt-6.1-terra', 'GPT-6.1 Terra'),
        model('gpt-6-luna', 'GPT-6-Luna'),
        model('gpt-5.6-luna', 'GPT-5.6-Luna'),
      ],
    }),
  )
  expect(models.map((m) => m.name)).toEqual([
    'GPT-6.3-Astra',
    'GPT-6.2-Sol',
    'GPT-6.1-Terra',
    'GPT-6-Luna',
  ])
})

test('AGY marks the model saved in its settings as the startup model', () => {
  const output =
    'gemini-4-neon-low\tGemini 4 Neon (Low)\ngemini-helium-xhigh\tGemini Helium (XHigh)'
  expect(agyModels(output, 'Gemini Helium (XHigh)').map((m) => m.isDefault)).toEqual([false, true])
  expect(agyModels(output).some((m) => m.isDefault)).toBe(false)
})

test('Codex starts with the configured model or else the first offered one', () => {
  const model = (slug: string) => ({
    slug,
    display_name: slug,
    visibility: 'list',
    default_reasoning_level: 'low',
    supported_reasoning_levels: [],
  })
  const output = JSON.stringify({ models: [model('gpt-6.3-astra'), model('gpt-6-luna')] })
  const startup = (configured?: string) =>
    codexModels(output, configured).find((m) => m.isDefault)?.id
  expect(startup('gpt-6-luna')).toBe('gpt-6-luna')
  expect(startup()).toBe('gpt-6.3-astra')
})

test('Claude starts with the configured model or else the default one', () => {
  const output = JSON.stringify({
    type: 'control_response',
    response: {
      request_id: 'models',
      response: {
        models: [
          { value: 'default', resolvedModel: 'claude-opus-5-5' },
          { value: 'opus', displayName: 'Opus 5.5', resolvedModel: 'claude-opus-5-5' },
          { value: 'sonnet', displayName: 'Sonnet 5.5', resolvedModel: 'claude-sonnet-5-5' },
        ],
      },
    },
  })
  const startup = (configured?: string) =>
    claudeModels(output, configured).find((m) => m.isDefault)?.id
  expect(startup()).toBe('opus')
  expect(startup('sonnet')).toBe('sonnet')
  expect(startup('claude-sonnet-5-5[1m]')).toBe('sonnet')
  expect(startup('claude-unknown')).toBeUndefined()
})

test('built-in agents leave model and effort to each CLI', () => {
  expect(launchCommand({ ...target, cli: 'claude' })).toEqual(['claude'])
  expect(launchCommand({ ...target, cli: 'agy' })).toEqual(['agy'])
  expect(launchCommand({ ...target, cli: 'codex' })).toEqual([
    'codex',
    '--no-daemon',
    '-c',
    'tui.terminal_title=["thread-id"]',
  ])
})

test('terminals without the current launch options are not reused', () => {
  const agent = { ...target, cli: 'claude' as const, id: 'claude' }
  expect(matchesCommand(agent, ['claude'])).toBe(false)
  expect(matchesCommand(agent, ['claude', '--model', 'haiku'])).toBe(false)
})

test('Claude uses the selected model and effort', () => {
  expect(launchCommand({ ...target, cli: 'claude', model: 'opus', effort: 'high' })).toEqual([
    'claude',
    '--model',
    'opus',
    '--effort',
    'high',
  ])
})

test('Claude initialization keeps only the latest aliases in grade order without duplicating default', () => {
  const models = claudeModels(
    JSON.stringify({
      type: 'control_response',
      response: {
        request_id: 'models',
        response: {
          models: [
            { value: 'default' },
            { value: 'haiku', displayName: 'Haiku', resolvedModel: 'claude-haiku-5-5' },
            { value: 'fable', displayName: 'Fable 5.2', supportedEffortLevels: ['high', 'max'] },
            { value: 'claude-fable-5-1', displayName: 'Fable 5.1' },
            { value: 'claude-opus-4-8', displayName: 'Opus 4.8' },
          ],
        },
      },
    }),
  )
  expect(models.map((m) => m.id)).toEqual(['fable', 'haiku'])
  expect(models[0]).toMatchObject({
    name: 'Fable 5.2',
    efforts: ['high', 'max'],
    defaultEffort: 'high',
  })
  expect(models[1]).toMatchObject({ resolvedId: 'claude-haiku-5-5', efforts: [] })
})

test('Claude reconnects to terminals using the bundled plugin path from src/server', () => {
  const plugin = resolve(import.meta.dir, '../../../src/server') + '/../../claude-mod'
  const args = [
    'claude',
    '--settings',
    JSON.stringify({ env: { HWCX_CONTEXT_DIR: contextDir } }),
    '--plugin-dir',
    plugin,
  ]
  expect(matchesCommand({ ...target, cli: 'claude' }, args)).toBe(true)
})

test('restarted terminals resume the thread and are still recognized', async () => {
  const thread = '01234567-89ab-cdef-0123-456789abcdef'
  for (const [cli, flag] of [
    ['codex', 'resume'],
    ['agy', '--conversation'],
  ] as const) {
    const agent = { ...target, cli }
    const command = await prepareCommand(agent, thread)
    const base = await prepareCommand(agent)
    const options = cli === 'codex' ? ['-c', 'check_for_update_on_startup=false'] : []
    expect(command).toEqual([...base, ...options, flag, thread])
    expect(matchesCommand(agent, [...base, flag, thread])).toBe(true)
    expect(matchesCommand(agent, command)).toBe(true)
  }
})

test('permission flags are provider-specific and retained when resuming', async () => {
  const thread = '00000000-0000-4000-8000-000000000001'
  for (const [cli, flags] of [
    ['codex', ['--sandbox', 'danger-full-access', '--ask-for-approval', 'never']],
    ['claude', ['--permission-mode', 'bypassPermissions']],
    ['agy', ['--dangerously-skip-permissions']],
  ] as const) {
    const agent = { ...target, cli, permissionMode: 'bypass' as const }
    const command = await prepareCommand(agent, thread)
    expect(
      command.slice(command.indexOf(flags[0]), command.indexOf(flags[0]) + flags.length),
    ).toEqual([...flags])
    expect(matchesCommand(agent, command)).toBe(true)
    expect(matchesCommand({ ...target, cli }, command)).toBe(false)
  }
  expect(launchCommand({ ...target, cli: 'codex', permissionMode: 'auto' })).toContain(
    '--approve-for-me',
  )
  expect(launchCommand({ ...target, cli: 'claude', permissionMode: 'edits' })).toEqual([
    'claude',
    '--permission-mode',
    'acceptEdits',
  ])
  expect(launchCommand({ ...target, cli: 'agy', permissionMode: 'edits' })).toEqual([
    'agy',
    '--mode',
    'accept-edits',
  ])
  expect(launchCommand({ ...target, cli: 'agy', permissionMode: 'auto' })).toEqual([
    'agy',
    '--mode',
    'auto',
  ])
})

test('disabled skills add a fixed flag that is retained when resuming', async () => {
  const thread = '00000000-0000-4000-8000-000000000002'
  for (const [cli, flags] of [
    ['claude', ['--disallowedTools', 'Skill']],
    ['codex', ['-c', 'skills.include_instructions=false']],
  ] as const) {
    const agent = { ...target, cli, skillsDisabled: true }
    const command = await prepareCommand(agent, thread)
    const start = command.indexOf(flags[1]) - 1
    expect(command.slice(start, start + 2)).toEqual([...flags])
    expect(matchesCommand(agent, command)).toBe(true)
    expect(matchesCommand({ ...target, cli }, command)).toBe(false)
    expect(matchesCommand(agent, await prepareCommand({ ...target, cli }, thread))).toBe(false)
  }
})

test('Codex extends the context and sets the threshold only for postponed launch and resume', async () => {
  const standard = { ...target, cli: 'codex' as const }
  const postponed = { ...standard, compactionPostponed: true }
  for (const thread of [undefined, '00000000-0000-4000-8000-000000000002']) {
    const normal = await prepareCommand(standard, thread)
    const longer = await prepareCommand(postponed, thread)
    const overrides = [
      '-c',
      'model_context_window=872000',
      '-c',
      'model_auto_compact_token_limit=700000',
    ]
    const index = longer.indexOf(overrides[1]) - 1
    expect(longer.slice(index, index + overrides.length)).toEqual(overrides)
    expect(longer.toSpliced(index, overrides.length)).toEqual(normal)
    expect(matchesCommand(standard, normal)).toBe(true)
    expect(matchesCommand(postponed, longer)).toBe(true)
    expect(matchesCommand(standard, longer)).toBe(false)
    expect(matchesCommand(postponed, normal)).toBe(false)
  }
})

test('Antigravity applies both compaction thresholds on launch and resume', async () => {
  const standard = { ...target, cli: 'agy' as const }
  const postponed = { ...standard, compactionPostponed: true }
  for (const thread of [undefined, '00000000-0000-4000-8000-000000000002']) {
    const normal = await prepareCommand(standard, thread)
    const longer = await prepareCommand(postponed, thread)
    const settings = {
      ...defaultAppSettings,
      agyStandardCompactionWindow: 400_000,
      agyPostponedCompactionWindow: 1_000_000,
    } as const
    const shorter = await prepareCommand(standard, thread, [], '', settings)
    const longest = await prepareCommand(postponed, thread, [], '', settings)
    expect(shorter).toEqual(normal.with(1, 'AGY_CLI_AUTO_COMPACT_OVERRIDE=400000'))
    expect(longest).toEqual(normal.with(1, 'AGY_CLI_AUTO_COMPACT_OVERRIDE=1000000'))
    expect(matchesCommand(standard, shorter)).toBe(true)
    expect(matchesCommand(postponed, longest)).toBe(true)
    expect(matchesCommand(standard, normal.with(1, 'OTHER=512000'))).toBe(false)
    expect(normal.slice(0, 3)).toEqual(['env', 'AGY_CLI_AUTO_COMPACT_OVERRIDE=512000', 'agy'])
    expect(longer).toEqual(normal.with(1, 'AGY_CLI_AUTO_COMPACT_OVERRIDE=700000'))
    expect(matchesCommand(standard, normal)).toBe(true)
    expect(matchesCommand(standard, normal.slice(2))).toBe(true)
    expect(matchesCommand(postponed, normal.slice(2))).toBe(false)
    expect(matchesCommand(postponed, longer)).toBe(true)
    expect(matchesCommand(standard, longer)).toBe(false)
    expect(matchesCommand(postponed, normal)).toBe(false)
  }
})

test('postponed compaction adds the chosen length and still matches terminals launched with another one', async () => {
  const thread = '00000000-0000-4000-8000-000000000002'
  const standard = { ...target, cli: 'claude' as const }
  const postponed = { ...standard, compactionPostponed: true }
  const command = await prepareCommand(postponed, thread)
  const start = command.indexOf('--autocompact')
  expect(command.slice(start, start + 2)).toEqual(['--autocompact', '700000'])
  const longer = await prepareCommand(postponed, thread, [], '', {
    ...defaultAppSettings,
    postponedCompactionWindow: 1_000_000,
  })
  expect(longer.slice(start, start + 2)).toEqual(['--autocompact', '1000000'])
  const launchedBefore = command.with(start + 1, '700k')
  for (const launched of [command, longer, launchedBefore])
    expect(matchesCommand(postponed, launched)).toBe(true)
  expect(matchesCommand(standard, command)).toBe(false)
  expect(matchesCommand(postponed, await prepareCommand(standard, thread))).toBe(false)
})

test('selected remote MCP servers are passed to every provider next to hwcx', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-')
  const demo = 'http://192.0.2.10:8000/mcp'
  const options = (cli: Provider) =>
    messagingOptions(
      { ...target, id: 'c'.repeat(24), cli, remoteMcpServers: [{ name: 'demo-calc', url: demo }] },
      true,
      dir,
    )
  const hwcx = expect.stringContaining('http://127.0.0.1:3000/mcp/')
  expect(options('codex')).toEqual([
    '-c',
    expect.stringContaining('mcp_servers.hwcx.url="http://127.0.0.1:3000/mcp/'),
    '-c',
    `mcp_servers.demo-calc.url="${demo}"`,
  ])
  expect(JSON.parse(options('claude')[1]!)).toEqual({
    mcpServers: { hwcx: { type: 'http', url: hwcx }, 'demo-calc': { type: 'http', url: demo } },
  })
  const plugin = options('agy')[1] + '/.agents/plugins/hwcx/mcp_config.json'
  expect((await Bun.file(plugin).json()).mcpServers).toMatchObject({
    hwcx: { serverUrl: hwcx },
    'demo-calc': { serverUrl: demo },
  })
  rmSync(dir, { recursive: true, force: true })
})

test('existing Antigravity terminals with the context-only title still match', () => {
  const agent = { ...target, cli: 'agy' as const }
  const command = `bun -e 'const {conversation_id:id,context_window:c}=await Bun.stdin.json(); console.log("agy",id,c.total_input_tokens,c.context_window_size,c.used_percentage)'`
  const args = ['agy', '--settings', JSON.stringify({ title: { type: 'command', command } })]
  expect(matchesCommand(agent, args)).toBe(true)
  expect(matchesCommand(agent, [...args, '--conversation', crypto.randomUUID()])).toBe(true)
  expect(matchesCommand(agent, ['agy', '--settings', '{}'])).toBe(false)
})

test('Antigravity always trusts its workspace and still matches terminals launched without it', async () => {
  const agent = { ...target, cli: 'agy' as const, cwd: '/tmp/new tree' }
  const command = await prepareCommand(agent)
  const resumed = await prepareCommand(agent, '01234567-89ab-cdef-0123-456789abcdef')
  const settings = (args: string[]) => JSON.parse(args[args.indexOf('--settings') + 1]!)
  expect(settings(command).trustedWorkspaces).toEqual([agent.cwd])
  expect(settings(resumed).trustedWorkspaces).toEqual([agent.cwd])
  expect(matchesCommand(agent, command)).toBe(true)
  expect(matchesCommand(agent, resumed)).toBe(true)
  expect(matchesCommand(agent, ['agy', ...agyTitleOptions()])).toBe(true)
  expect(matchesCommand({ ...agent, cwd: '/tmp/other' }, command)).toBe(false)
})

test('Codex and Claude Code decide folder trust themselves in every permission mode', async () => {
  for (const cli of ['codex', 'claude'] as const)
    for (const permissionMode of permissionModes[cli]) {
      const command = await prepareCommand({ ...target, cli, permissionMode })
      expect(command.join(' ')).not.toMatch(/trust/i)
    }
})

test('a model list that failed to load is retried before the usual expiry', async () => {
  const model = { id: 'm', name: 'M', efforts: [], isDefault: true }
  let nowMs = 0
  let loads = 0
  let codexFails = true
  const getCatalog = createCatalog(
    async () => {
      loads++
      return { codex: codexFails ? undefined : [model], claude: [model], agy: [] }
    },
    () => nowMs,
  )
  expect(await getCatalog()).toEqual({ codex: [], claude: [model], agy: [] })
  await getCatalog()
  expect(loads).toBe(1)
  codexFails = false
  nowMs = 60_000
  expect((await getCatalog()).codex).toEqual([model])
  nowMs += 60_000
  await getCatalog()
  expect(loads).toBe(2)
  nowMs += 60 * 60_000
  expect((await getCatalog({ allowExpired: true })).codex).toEqual([model])
  expect(loads).toBe(2)
  await getCatalog()
  expect(loads).toBe(3)
})
