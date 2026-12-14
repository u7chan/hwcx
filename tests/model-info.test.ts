import { expect, test } from 'bun:test'
import { parseModelInfo } from '../src/server/providers/model-info'

test('reads the model and effort without returning other footer text', () => {
  expect(parseModelInfo('claude', '  Haiku 5.5 high │ 1%\n  auto mode on\n')).toEqual({
    model: 'Haiku 5.5',
    id: 'claude-haiku-5-5',
    effort: 'high',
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
  })
})

test('reads the Fable footer', () => {
  expect(parseModelInfo('claude', 'Fable 5.2 xhigh │ 1%')?.id).toBe('claude-fable-5-2')
})
