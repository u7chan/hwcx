import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { repositoryRoot, worktrees } from '../src/server/projects/repositories'

test('registration resolves linked worktrees and tracks branch changes by path', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-git-')
  try {
    const root = dir + '/repo'
    const linked = dir + '/作業 先'
    expect(repositoryRoot(dir)).toBeUndefined()
    expect(repositoryRoot('.')).toBeUndefined()
    await Bun.$`git init -q -b main ${root}`
    expect(repositoryRoot(root)).toBe(root)
    expect(repositoryRoot(root + '/.git')).toBeUndefined()
    await Bun.$`git -C ${root} -c user.name=test -c user.email=test@example.org commit -qm init --allow-empty`
    await Bun.$`git -C ${root} worktree add -q -b feat/test ${linked}`
    expect(repositoryRoot(linked)).toBe(root)
    expect(worktrees(root)[1]).toMatchObject({ id: linked, branch: 'feat/test', available: true })
    await Bun.$`git -C ${linked} checkout -q --detach`
    expect(worktrees(root)[1]).toMatchObject({ id: linked, branch: 'detached HEAD' })
    rmSync(linked, { recursive: true })
    expect(worktrees(root)[1]?.available).toBe(false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
