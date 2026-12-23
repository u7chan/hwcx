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
