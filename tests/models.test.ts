import { resolve } from 'node:path'
import { contextDir } from '../src/server/providers/claude'
import { expect, test } from 'bun:test'
import { agyModels, claudeModels, codexModels } from '../src/server/providers/models'
import { launchCommand, matchesCommand } from '../src/server/providers/commands'

const target = { id: 'test', cwd: '/tmp', name: 'test' }

test('AGY groups and orders variants and launches the selected slug', () => {
  const models = agyModels('gemini-high\tGemini (High)\ngemini-low\tGemini (Low)\nother\tOther')
  expect(models[0]?.efforts).toEqual(['low', 'high'])
  expect(models[1]?.efforts).toEqual([])
  expect(launchCommand({ ...target, cli: 'agy', model: 'gemini', effort: 'low' })).toEqual([
    'agy',
    '--model',
    'gemini-low',
  ])
})

test('Codex preserves catalog order of levels and uses the chosen level', () => {
  const [model] = codexModels(
    JSON.stringify({
      models: [
        {
          slug: 'test',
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

test('only built-in agents accept their previous launch settings on reconnect', () => {
  const agent = { ...target, cli: 'claude' as const, id: 'claude' }
  const previous = ['claude', '--model', 'haiku']
  expect(matchesCommand(agent, previous)).toBe(true)
  expect(matchesCommand(agent, ['claude'])).toBe(true)
  expect(matchesCommand(agent, ['claude', '--model', 'other'])).toBe(false)
  expect(matchesCommand({ ...agent, id: 'custom', model: 'opus' }, previous)).toBe(false)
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

test('Claude initialization preserves model order and Fable levels without duplicating default', () => {
  const models = claudeModels(
    JSON.stringify({
      type: 'control_response',
      response: {
        request_id: 'models',
        response: {
          models: [
            { value: 'default' },
            { value: 'fable', displayName: 'Fable 5.2', supportedEffortLevels: ['high', 'max'] },
            { value: 'haiku', displayName: 'Haiku' },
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
  expect(models[1]?.efforts).toEqual([])
})

test('Claude reconnects to terminals using the bundled plugin path from src/server', () => {
  const plugin = resolve(import.meta.dir, '../src/server') + '/../../claude-mod'
  const args = [
    'claude',
    '--settings',
    JSON.stringify({ env: { HWCX_CONTEXT_DIR: contextDir } }),
    '--plugin-dir',
    plugin,
  ]
  expect(matchesCommand({ ...target, cli: 'claude' }, args)).toBe(true)
})
