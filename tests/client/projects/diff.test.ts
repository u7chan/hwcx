import { expect, test } from 'bun:test'
import {
  type DiffLine,
  highlightDiff,
  pairedRows,
  parseDiff,
} from '../../../src/client/projects/diff'

const read = (diff: string) =>
  parseDiff(diff).map(({ kind, number, text }) => `${kind} ${number ?? ''} ${text}`.trimEnd())

test('a diff numbers removed lines by the old file and the others by the new file', () => {
  expect(
    read('@@ -3,3 +3,4 @@\n same\n-old\n+new\n+more\n end\r\n@@ -40 +41,0 @@\n-last\n'),
  ).toEqual([
    'same 3 same',
    'removed 4 old',
    'added 4 new',
    'added 5 more',
    'same 6 end',
    'gap',
    'removed 40 last',
  ])
})

test('a diff keeps content that looks like diff syntax and drops the missing newline note', () => {
  expect(
    read('@@ -1,2 +1,3 @@\n--- a/file\n+++ b/file\n+@@ -1 +1 @@\n \n\\ No newline at end of file'),
  ).toEqual(['removed 1 -- a/file', 'added 1 ++ b/file', 'added 2 @@ -1 +1 @@', 'same 3'])
  expect(read('')).toEqual([])
})

test('two columns put replaced lines side by side and leave the missing side empty', () => {
  const rows = pairedRows(
    parseDiff('@@ -3,5 +3,5 @@\n a\n-b\n-c\n+B\n d\n+e\n+f\n g\n@@ -20,2 +20 @@\n-x\n+X\n-y\n'),
  )
  const side = (line?: DiffLine) => (line ? `${line.number ?? ''}${line.text}` : '')
  expect(rows.map(({ before, after }) => [side(before), side(after)])).toEqual([
    ['3a', '3a'],
    ['4b', '4B'],
    ['5c', ''],
    ['6d', '5d'],
    ['', '6e'],
    ['', '7f'],
    ['7g', '8g'],
    ['', ''],
    ['20x', '20X'],
    ['21y', ''],
  ])
})

test('two columns give file names and notes a whole row without pairing across files', () => {
  const rows = pairedRows([
    { kind: 'file', text: 'a.ts' },
    ...parseDiff('@@ -1 +1 @@\n-a\n'),
    { kind: 'file', text: 'b.ts' },
    ...parseDiff('@@ -0,0 +1 @@\n+b\n'),
    { kind: 'file', text: 'image.png' },
    { kind: 'note', text: '表示できる差分はありません' },
  ])
  const side = (line?: DiffLine) => (line ? `${line.number ?? ''}${line.text}` : '')
  expect(rows.map(({ before, after }) => [side(before), side(after)])).toEqual([
    ['a.ts', ''],
    ['1a', ''],
    ['b.ts', ''],
    ['', '1b'],
    ['image.png', ''],
    ['表示できる差分はありません', ''],
  ])
})

test('a diff highlights the old and the new text separately', () => {
  const diff = '@@ -1,3 +1,3 @@\n-/* old\n+const a = 1\n b\n- */\n@@ -9 +9 @@\n-1\n+2\n'
  const kinds = highlightDiff(parseDiff(diff), 'a.ts').map(({ kind, text, tokens }) => {
    if (kind !== 'gap') expect(tokens!.map((token) => token.text).join('')).toBe(text)
    return [kind, tokens?.[0].kind]
  })
  expect(kinds).toEqual([
    ['removed', 'comment'],
    ['added', 'keyword'],
    ['same', undefined],
    ['removed', 'comment'],
    ['gap', undefined],
    ['removed', 'literal'],
    ['added', 'literal'],
  ])
})
