import { expect, test } from 'bun:test'
import { claudeSelection, parseModelInfo } from '../../../src/server/providers/model-info'

test('reads the model and effort without returning other footer text', () => {
  expect(
    parseModelInfo('claude', '  Haiku 5.5 high │ 1%\n  ⏵⏵ auto mode on (shift+tab to cycle)\n'),
  ).toEqual({
    model: 'Haiku 5.5',
    id: 'claude-haiku-5-5',
    effort: 'high',
    permissionMode: 'auto',
  })
  expect(
    parseModelInfo('codex', '  GPT-6-Luna medium · thread title · Context 1% used\n\n'),
  ).toEqual({
    model: 'GPT-6-Luna',
    id: 'gpt-6-luna',
    effort: 'medium',
  })
  expect(parseModelInfo('agy', '? for shortcuts      auto · Gemini 4 Hydrogen · medium')).toEqual({
    model: 'Gemini 4 Hydrogen',
    id: 'gemini-4-hydrogen',
    effort: 'medium',
    permissionMode: 'auto',
  })
})

test('reads the Claude ID in Antigravity as agy lists it', () => {
  expect(parseModelInfo('agy', '? for shortcuts      auto · Claude Sonnet 5.5 · low')).toEqual({
    model: 'Claude Sonnet 5.5',
    id: 'claude-sonnet-5-5',
    effort: 'low',
    permissionMode: 'auto',
  })
})

test('ignores earlier messages and unknown footer formats', () => {
  expect(parseModelInfo('codex', 'GPT-6-Luna high · example\n>\n---\nmenu')).toBeNull()
  expect(parseModelInfo('claude', 'unknown model high')).toBeNull()
})

test('reads a Codex model whose name has a space', () => {
  expect(
    parseModelInfo(
      'codex',
      '  GPT-6.1 Terra low · Ask for approval · Context 0% used\n  ? for shortcuts',
    ),
  ).toEqual({
    model: 'GPT-6.1 Terra',
    id: 'gpt-6.1-terra',
    effort: 'low',
    permissionMode: 'ask',
  })
})

test('reads the Fable footer', () => {
  expect(parseModelInfo('claude', 'Fable 5.2 xhigh │ 1%')?.id).toBe('claude-fable-5-2')
})

test('reads each permission mode as a short label shared across CLIs', () => {
  const claude = (modeLine: string) =>
    parseModelInfo('claude', 'Haiku 5.5 medium │ 8%\n  ' + modeLine)?.permissionMode
  expect(claude('⏸ manual mode on')).toBe('ask')
  expect(claude('⏵⏵ accept edits on (shift+tab to cycle)')).toBe('edits')
  expect(claude('⏸ plan mode on (shift+tab to cycle)')).toBe('plan')
  expect(claude('⏵⏵ bypass permissions on (shift+tab to cycle)')).toBe('bypass')

  const codex = (mode: string) =>
    parseModelInfo('codex', 'GPT-6-Luna low · ' + mode + ' · Context 0% used')?.permissionMode
  expect(codex('Ask for approval')).toBe('ask')
  expect(codex('Approve for me')).toBe('auto')
  expect(codex('Full Access')).toBe('bypass')
  expect(codex('Read Only')).toBe('read-only')

  const agy = (mode: string) =>
    parseModelInfo('agy', '? for shortcuts   ' + mode + ' · Gemini 4 Hydrogen · low')
      ?.permissionMode
  expect(agy('accept-edits')).toBe('edits')
  expect(agy('plan')).toBe('plan')
})

test('omits the permission mode when the footer does not show a known one', () => {
  expect(parseModelInfo('claude', 'Haiku 5.5 medium │ 8%\n  ? for shortcuts')).toEqual({
    model: 'Haiku 5.5',
    id: 'claude-haiku-5-5',
    effort: 'medium',
  })
  expect(
    parseModelInfo('codex', 'GPT-6-Luna medium · Thread title · Context 1% used'),
  ).not.toHaveProperty('permissionMode')
})

test('Claude uses launch settings until the plugin reports the request', () => {
  const launch = { model: 'opus', effort: 'high' }
  expect(parseModelInfo('claude', '', claudeSelection(launch))).toMatchObject({
    model: 'Opus',
    effort: 'high',
  })
  const initial = { model: 'claude-opus-5-5', initial: true }
  expect(parseModelInfo('claude', '', claudeSelection(launch, initial))).toMatchObject({
    model: 'Opus 5.5',
    effort: 'high',
  })
  const request = { model: 'claude-haiku-4-5-20251001', effort: 'medium', initial: false }
  expect(
    parseModelInfo('claude', 'Opus 5.5 high\n⏸ plan mode on', claudeSelection(launch, request)),
  ).toEqual({
    id: request.model,
    model: 'Haiku 4.5',
    effort: 'medium',
    permissionMode: 'plan',
  })
  expect(claudeSelection(launch, { ...request, effort: undefined }).effort).toBeUndefined()
})

test('Claude default shows only available information without a status line', () => {
  expect(parseModelInfo('claude', '', claudeSelection({}))).toBeNull()
  const selection = claudeSelection({}, { model: 'claude-sonnet-4-6', initial: true })
  const info = parseModelInfo('claude', '', selection)
  expect(info?.model).toBe('Sonnet 4.6')
  expect(info?.effort).toBeUndefined()
})

test('Codex shows the selected model without a custom status line', () => {
  const selection = { model: 'gpt-6-luna', effort: 'high' }
  expect(parseModelInfo('codex', '', selection)).toMatchObject({
    ...selection,
    id: selection.model,
  })
  expect(
    parseModelInfo('codex', 'GPT-6-Luna low · Read only · Context 1% used', selection),
  ).toMatchObject({
    ...selection,
    permissionMode: 'read-only',
  })
})

test('Codex only fills missing effort from a matching footer', () => {
  const screen = 'GPT-6-Luna medium · Context 1% used'
  expect(parseModelInfo('codex', screen, { model: 'gpt-6-luna' })?.effort).toBe('medium')
  expect(parseModelInfo('codex', screen, { model: 'gpt-6' })?.effort).toBeUndefined()
  expect(parseModelInfo('codex', screen, {})?.id).toBe('gpt-6-luna')
  expect(parseModelInfo('codex', screen, { effort: 'high' })?.effort).toBe('high')
})
