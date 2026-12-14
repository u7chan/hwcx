import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename } from 'node:path'
import type { Project } from '../../shared/project'
import { originUrl, repositoryRoot, worktreeBase, worktrees } from './repositories'
import { writeSettings } from './settings'

type Registration = { id: string; path: string }

function registrations(dir: string): Registration[] {
  const file = dir + '/projects.json'
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
}

export function registerProject(dir: string, input: string, home = homedir()) {
  const path = repositoryRoot(input)
  if (!path) return 'invalid'
  const entries = registrations(dir)
  if (entries.some((item) => item.path === path)) return 'duplicate'
  // Preserve saved agent links only at their original repository locations.
  const id =
    path === home + '/.local/share/hwcx/sandbox'
      ? 'sandbox'
      : path === home + '/workspace/hwcx'
        ? 'hwcx'
        : crypto.randomUUID()
  writeSettings(dir + '/projects.json', [...entries, { id, path }])
  return 'created'
}

export function registeredProjects(dir: string): Project[] {
  return registrations(dir).map(({ id, path }) => {
    const trees = worktrees(path)
    if (id === 'hwcx') {
      const dev = trees.find((tree) => tree.path === path + '-dev')
      if (dev) dev.id = 'dev'
    }
    const url = trees[0]?.path === path && originUrl(path)
    return {
      id,
      name: basename(path),
      repository: url ? { kind: 'remote', url } : { kind: 'local', path },
      worktreeBase: trees[0]?.path === path ? worktreeBase(path) : undefined,
      worktrees: trees[0]?.path === path ? trees : [],
      agents: [],
    }
  })
}

export function registeredPaths(dir: string) {
  return registrations(dir).map((item) => item.path)
}

export function unregisterProject(dir: string, id: string) {
  const entries = registrations(dir)
  const remaining = entries.filter((item) => item.id !== id)
  if (remaining.length === entries.length) return false
  writeSettings(dir + '/projects.json', remaining)
  return true
}
