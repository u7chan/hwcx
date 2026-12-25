import { expect, test } from 'bun:test'
import { lineRange, markdownTarget } from '../../../src/client/projects/markdown-link'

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

test('message links resolve from the workspace root', () => {
  expect(markdownTarget('', './src/lanes.py#L42-L58')).toEqual({
    path: 'src/lanes.py',
    anchor: 'L42-L58',
  })
  for (const href of [
    '../lanes.py',
    '/src/a.ts#L42',
    'src/a.ts:42',
    'src/',
    'src%2F',
    'src/.',
    'src/sub/..',
  ])
    expect(markdownTarget('', href)).toBeUndefined()
})

test('line anchors use positive, ordered line numbers', () => {
  expect(lineRange('L42')).toEqual({ start: 42, end: 42 })
  expect(lineRange('L999-L1001')).toEqual({ start: 999, end: 1001 })
  for (const anchor of ['L0', 'L3-L1', 'L42-L', 'L2heading', 'L99999999999999999999'])
    expect(lineRange(anchor)).toBeUndefined()
})
