import { expect, test } from 'bun:test'
import { parseModelInfo } from '../src/server/model-info'

test('reads the model and effort without returning other footer text', () => {
  expect(parseModelInfo('claude', '  Haiku 5.5 high │ 1%\n  auto mode on\n')).toEqual({
    model: 'Haiku 5.5',
    effort: 'high',
  })
  expect(
    parseModelInfo('codex', '  GPT-6-Luna medium · thread title · Context 1% used\n\n'),
  ).toEqual({
    model: 'GPT-6-Luna',
    effort: 'medium',
  })
  expect(parseModelInfo('agy', '? for shortcuts      auto · Gemini 4 Hydrogen · medium')).toEqual({
    model: 'Gemini 4 Hydrogen',
    effort: 'medium',
  })
})

test('ignores earlier messages and unknown footer formats', () => {
  expect(parseModelInfo('codex', 'GPT-6-Luna high · example\n>\n---\nmenu')).toBeNull()
  expect(parseModelInfo('claude', 'unknown model high')).toBeNull()
})
