import { expect, test } from 'bun:test'
import { currentSettings } from '../../../src/server/projects/current-settings'
import { parseModelInfo, parseScreenSettings } from '../../../src/server/providers/model-info'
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
  expect(currentSettings(claude, info, { permissionMode: 'ask' }, catalog)).toEqual({
    model: 'haiku',
    effort: 'medium',
    permissionMode: 'ask',
    modelConfirmed: false,
    permissionRead: true,
  })
  expect(currentSettings(claude, info, { permissionMode: 'plan' }, catalog)).toMatchObject({
    permissionMode: 'plan',
    permissionRead: true,
  })
})

test('unreadable settings fall back to the saved ones and say so', () => {
  const saved = { model: 'opus', effort: 'low', permissionMode: 'bypass' } as const
  const unread = { ...saved, modelConfirmed: false, permissionRead: false }
  expect(currentSettings(claude, null, undefined, catalog)).toEqual(unread)
  expect(currentSettings(claude, { ...info, id: 'claude-opus-4-8' }, {}, catalog)).toEqual(unread)
  expect(currentSettings(claude, { ...info, effort: '' }, {}, catalog)).toEqual(unread)
  const codex = { cli: 'codex', permissionMode: 'ask' } as const
  expect(
    currentSettings(
      codex,
      { id: 'gpt-6-luna', model: 'GPT-6-Luna', effort: 'low' },
      { permissionMode: 'custom' },
      catalog,
    ),
  ).toEqual({
    model: undefined,
    effort: undefined,
    permissionMode: 'ask',
    modelConfirmed: false,
    permissionRead: false,
  })
})

test('Antigravity launched with full access is not read as the mode in its footer', () => {
  const agy = { cli: 'agy', permissionMode: 'bypass' } as const
  expect(currentSettings(agy, info, { permissionMode: 'edits' }, catalog).permissionMode).toBe(
    'bypass',
  )
})

test('an Antigravity model is found by its display name when the version is left out', () => {
  const agy = { cli: 'agy', model: 'gemini-4-neon', effort: 'low' } as const
  const hydrogen = { id: 'gemini-hydrogen', model: 'Gemini Hydrogen', effort: 'medium' }
  expect(currentSettings(agy, hydrogen, {}, catalog)).toMatchObject({
    model: 'gemini-4-hydrogen',
    effort: 'medium',
    modelConfirmed: true,
  })
})

test('the model Claude Code borrows for planning does not replace Haiku', () => {
  const sonnet = { id: 'claude-sonnet-5-6', model: 'Sonnet 5.6', effort: 'medium' }
  expect(currentSettings({ ...claude, model: 'haiku' }, sonnet, {}, catalog)).toMatchObject({
    model: 'haiku',
    effort: 'low',
    modelConfirmed: false,
  })
  expect(currentSettings(claude, sonnet, {}, catalog)).toMatchObject({ model: 'sonnet' })
})

test('a Codex model switched on screen wins over its older history', () => {
  const codex = {
    cli: 'codex',
    model: 'gpt-6-luna',
    effort: 'low',
    permissionMode: 'bypass',
  } as const
  const read = (screen: string) =>
    currentSettings(
      codex,
      parseModelInfo('codex', screen, codex),
      parseScreenSettings('codex', screen),
      catalog,
    )
  expect(read('GPT-6 Luna medium · Read Only')).toEqual({
    model: 'gpt-6-luna',
    effort: 'medium',
    permissionMode: 'read-only',
    modelConfirmed: true,
    permissionRead: true,
  })
  expect(read('Read Only · GPT-6-Luna medium')).toMatchObject({
    effort: 'medium',
    permissionMode: 'read-only',
    modelConfirmed: true,
  })
  expect(read('Title · GPT-6-Luna medium · GPT-6-Luna high')).toMatchObject({
    effort: 'low',
    modelConfirmed: false,
  })
  expect(read('› Full Access\n\n  Read Only\n  ? for shortcuts')).toMatchObject({
    permissionMode: 'read-only',
    permissionRead: true,
  })
  expect(read('› Draft\n  Full Access\n\n  GPT-6-Luna medium')).toMatchObject({
    permissionRead: false,
  })
  expect(read('GPT-6-Luna medium · Full Access · Read Only')).toMatchObject({
    permissionRead: false,
  })
})

test('screen settings are read even when the model is not known yet', () => {
  const codex = { cli: 'codex', permissionMode: 'bypass' } as const
  const read = (screen: string) => {
    expect(parseModelInfo('codex', screen, {})).toBeNull()
    return currentSettings(codex, null, parseScreenSettings('codex', screen), catalog)
  }
  expect(read('Read Only')).toMatchObject({ permissionMode: 'read-only', permissionRead: true })
  expect(read('Read Only · GPT-6-Luna medium')).toMatchObject({
    permissionMode: 'read-only',
    permissionRead: true,
  })
})
