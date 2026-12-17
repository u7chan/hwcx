import { expect, test } from 'bun:test'
import { parseDiff } from '../../../src/client/projects/diff'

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
