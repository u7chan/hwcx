import { expect, test } from 'bun:test'
import { markdownTarget } from '../../../src/client/projects/markdown-link'

test('Markdown paths resolve from the source directory and decode fragments separately', () => {
  const source = 'docs/guide/index.md'
  expect(markdownTarget(source, '.././a%20b%23c.md#%E7%AB%A0')).toEqual({
    path: 'docs/a b#c.md',
    anchor: '章',
  })
  expect(markdownTarget(source, '#見出し')).toEqual({ path: source, anchor: '見出し' })
  for (const href of [
    '../../../other.md',
    '%2e%2e/../../other.md',
    '/etc/passwd',
    '//example.com',
    'javascript:alert',
    'bad%xx',
  ])
    expect(markdownTarget(source, href)).toBeUndefined()
})
