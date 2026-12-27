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
    'src/a.ts:12-20',
    'src/a.ts:12:3-14:2',
    'src/',
    'src%2F',
    'src/.',
    'src/sub/..',
  ])
    expect(markdownTarget('', href)).toBeUndefined()
})

test('message links resolve absolute and file:// paths inside the workspace root', () => {
  const root = '/home/me/workspace/repo'
  expect(markdownTarget('', `${root}/lab/dist/melody.json`, root)).toEqual({
    path: 'lab/dist/melody.json',
    anchor: '',
  })
  expect(markdownTarget('', `${root}/src/app.ts:12`, root)).toEqual({
    path: 'src/app.ts',
    anchor: 'L12',
  })
  expect(markdownTarget('', `${root}/src/app.ts:12:3`, root)).toEqual({
    path: 'src/app.ts',
    anchor: 'L12',
  })
  expect(markdownTarget('', `${root}/src/app.ts:12-20`, root)).toEqual({
    path: 'src/app.ts',
    anchor: 'L12-L20',
  })
  expect(markdownTarget('', `${root}/src/app.ts:12:3-14:2`, root)).toEqual({
    path: 'src/app.ts',
    anchor: 'L12-L14',
  })
  expect(markdownTarget('', `${root}/src/app.ts:12#L4-L6`, root)).toEqual({
    path: 'src/app.ts',
    anchor: 'L4-L6',
  })
  expect(markdownTarget('', `file://${root}/docs/a%20b.md#L2`, root)).toEqual({
    path: 'docs/a b.md',
    anchor: 'L2',
  })
  expect(markdownTarget('', `FILE://${root}/src/a.ts:5`, `${root}/`)).toEqual({
    path: 'src/a.ts',
    anchor: 'L5',
  })
  expect(markdownTarget('', `${root}/src/a.ts?v=1#L9`, root)).toEqual({
    path: 'src/a.ts',
    anchor: 'L9',
  })
  for (const href of [
    `${root}-other/a.ts`,
    `${root}/../secret.txt`,
    `${root}/%2e%2e/secret.txt`,
    `${root}/a/../../secret.txt`,
    `${root}//etc/passwd`,
    root,
    `${root}/`,
    `${root}/sub/:12`,
    `${root}/sub/:12-20`,
    `${root}/src/a.ts:0`,
    `${root}/src/a.ts:0-5`,
    `${root}/src/a.ts:12-0`,
    '//example.com/a.ts',
    'file://example.com/home/me/workspace/repo/a.ts',
    '/tmp/output.json',
    `file://${root}/../secret.txt`,
  ])
    expect(markdownTarget('', href, root)).toBeUndefined()
  expect(markdownTarget('', `${root}/src/app.ts`)).toBeUndefined()
  expect(markdownTarget('', `file://${root}/src/app.ts`)).toBeUndefined()
  expect(markdownTarget('', `${root}/src/app.ts`, 'relative/root')).toBeUndefined()
})

test('line anchors use positive, ordered line numbers', () => {
  expect(lineRange('L42')).toEqual({ start: 42, end: 42 })
  expect(lineRange('L999-L1001')).toEqual({ start: 999, end: 1001 })
  for (const anchor of ['L0', 'L3-L1', 'L42-L', 'L2heading', 'L99999999999999999999'])
    expect(lineRange(anchor)).toBeUndefined()
})
