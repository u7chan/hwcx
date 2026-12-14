import { expect, test } from 'bun:test'
import { agyModels, claudeModels, codexModels } from '../src/server/models'
import { launchCommand } from '../src/server/terminal'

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
test('Claude keeps legacy flags unless configured', () => {
  expect(launchCommand({ ...target, cli: 'claude' })).toEqual(['claude', '--model', 'haiku'])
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
