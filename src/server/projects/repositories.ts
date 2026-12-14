import { realpathSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { remoteName } from '../../shared/remote'
import type { Worktree } from '../../shared/project'

export function originUrl(path: string) {
  const git = Bun.spawnSync(
    ['git', '-C', path, 'config', '--local', '--get', 'remote.origin.url'],
    {
      stderr: 'ignore',
    },
  )
  const url = git.stdout.toString().trim()
  if (git.success && remoteName(url)) return url
}

export function worktrees(path: string): Worktree[] {
  const git = Bun.spawnSync(['git', '-C', path, 'worktree', 'list', '--porcelain', '-z'], {
    stderr: 'ignore',
  })
  if (!git.success) return []
  const records = git.stdout.toString().split('\0\0')
  return records.flatMap((record, index) => {
    const [location, ...fields] = record.split('\0')
    if (!location?.startsWith('worktree ') || fields.includes('bare')) return []
    const path = location.slice('worktree '.length)
    const branch = fields.find((field) => field.startsWith('branch refs/heads/'))
    return [
      {
        id: index === 0 ? 'main' : path,
        path,
        branch: branch?.slice('branch refs/heads/'.length) ?? 'detached HEAD',
        available:
          !fields.includes('prunable') &&
          !fields.some((field) => field.startsWith('prunable ')) &&
          !!statSync(path, { throwIfNoEntry: false })?.isDirectory(),
      },
    ]
  })
}

export function repositoryRoot(input: string) {
  if (!isAbsolute(input) || input.includes('\0')) return
  try {
    const path = realpathSync(input)
    const trees = worktrees(path)
    if (trees[0]?.id === 'main' && trees.some((tree) => tree.path === path && tree.available))
      return trees[0].path
  } catch {
    return
  }
}
