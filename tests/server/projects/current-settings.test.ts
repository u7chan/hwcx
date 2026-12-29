import { expect, test } from 'bun:test'
import { currentSettings } from '../../../src/server/projects/current-settings'
import type { Catalog } from '../../../src/shared/project'

const efforts = ['low', 'medium']
const catalog: Catalog = {
  claude: [
    { id: 'opus', resolvedId: 'claude-opus-5-6', name: 'Opus', efforts, isDefault: true },
    { id: 'sonnet', resolvedId: 'claude-sonnet-5-6', name: 'Sonnet', efforts, isDefault: false },
    { id: 'haiku', resolvedId: 'claude-haiku-5-5', name: 'Haiku', efforts, isDefault: false },
  ],
  codex: [{ id: 'gpt-6-luna', name: 'GPT-6-Luna', efforts, isDefault: true }],
  agy: [{ id: 'gemini-4-hydrogen', name: 'Gemini Hydrogen', efforts, isDefault: false }],
}
const claude = { cli: 'claude', model: 'opus', effort: 'low', permissionMode: 'bypass' } as const
const info = { id: 'claude-haiku-5-5', model: 'Haiku 5.5', effort: 'medium' }

test('settings start from what was switched in the terminal', () => {
  expect(currentSettings(claude, { ...info, permissionMode: 'ask' }, catalog)).toEqual({
    model: 'haiku',
    effort: 'medium',
    permissionMode: 'ask',
    modelRead: true,
    permissionRead: true,
  })
  expect(currentSettings(claude, { ...info, permissionMode: 'plan' }, catalog)).toMatchObject({
    permissionMode: 'plan',
    permissionRead: true,
  })
})

test('unreadable settings fall back to the saved ones and say so', () => {
  const saved = { model: 'opus', effort: 'low', permissionMode: 'bypass' } as const
  const unread = { ...saved, modelRead: false, permissionRead: false }
  expect(currentSettings(claude, null, catalog)).toEqual(unread)
  expect(currentSettings(claude, { ...info, id: 'claude-opus-4-8' }, catalog)).toEqual(unread)
  expect(currentSettings(claude, { ...info, effort: '' }, catalog)).toEqual(unread)
  const codex = { cli: 'codex', permissionMode: 'ask' } as const
  expect(
    currentSettings(
      codex,
      { id: 'gpt-6-luna', model: 'GPT-6-Luna', effort: 'low', permissionMode: 'custom' },
      catalog,
    ),
  ).toEqual({
    model: undefined,
    effort: undefined,
    permissionMode: 'ask',
    modelRead: false,
    permissionRead: false,
  })
})

test('Antigravity launched with full access is not read as the mode in its footer', () => {
  const agy = { cli: 'agy', permissionMode: 'bypass' } as const
  expect(currentSettings(agy, { ...info, permissionMode: 'edits' }, catalog).permissionMode).toBe(
    'bypass',
  )
})

test('an Antigravity model is found by its display name when the version is left out', () => {
  const agy = { cli: 'agy', model: 'gemini-4-neon', effort: 'low' } as const
  const hydrogen = { id: 'gemini-hydrogen', model: 'Gemini Hydrogen', effort: 'medium' }
  expect(currentSettings(agy, hydrogen, catalog)).toMatchObject({
    model: 'gemini-4-hydrogen',
    effort: 'medium',
    modelRead: true,
  })
})

test('the model Claude Code borrows for planning does not replace Haiku', () => {
  const sonnet = { id: 'claude-sonnet-5-6', model: 'Sonnet 5.6', effort: 'medium' }
  expect(currentSettings({ ...claude, model: 'haiku' }, sonnet, catalog)).toMatchObject({
    model: 'haiku',
    effort: 'low',
    modelRead: false,
  })
  expect(currentSettings(claude, sonnet, catalog)).toMatchObject({ model: 'sonnet' })
})
