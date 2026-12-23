import { expect, test } from 'bun:test'
import { parsePermissionRequest } from '../../../src/server/conversation/permission-request'

const record = {
  at: 100_000,
  tool: 'Bash',
  target: 'cd work\nfor m in a b; do rm -rf m5-$m; done\nnpm run format\nrmdir old',
  description: 'Run tests',
}

test('削除を含む行を抜き出す', () => {
  expect(parsePermissionRequest(record, 100_000)).toEqual({
    tool: 'Bash',
    target: record.target,
    description: 'Run tests',
    deletions: ['for m in a b; do rm -rf m5-$m; done', 'rmdir old'],
  })
})

test('確認待ちになるより前の記録は使わない', () => {
  expect(parsePermissionRequest(record, 200_000)).toBeUndefined()
})

test('内容を示せない確認は使わない', () => {
  expect(parsePermissionRequest({ at: 100_000, tool: 'AskUserQuestion' }, 100_000)).toBeUndefined()
})

const deletionsIn = (target: string) =>
  parsePermissionRequest({ at: 100_000, tool: 'Bash', target }, 100_000)?.deletions

test('行末のバックスラッシュで続く行は、削除対象までまとめて抜き出す', () => {
  expect(deletionsIn('cd work\nrm -rf \\\n  build\necho done')).toEqual(['rm -rf \\\n  build'])
})

test.each([
  '/bin/rm -rf x',
  '\\rm -rf x',
  'bash -c "rm -rf x"',
  "sh -c 'cd a; rm x'",
  'find . | xargs rm;',
  '(rmdir)',
])('%s を削除を含む行として抜き出す', (line) => {
  expect(deletionsIn(line)).toEqual([line])
})

test.each(['npm run format', 'cat docs/rm.md', 'echo confirm'])('%s は削除とみなさない', (line) => {
  expect(deletionsIn(line)).toEqual([])
})

test('Bash 以外の確認は、引数の description を見出しにしない', () => {
  expect(
    parsePermissionRequest(
      { at: 100_000, tool: 'mcp__a__b', target: 'https://example.com', description: 'body' },
      100_000,
    ),
  ).toEqual({ tool: 'mcp__a__b', target: 'https://example.com', deletions: [] })
})
