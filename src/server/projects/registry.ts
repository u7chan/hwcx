import { existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Project } from '../../shared/project'
import { repositoryRoot, worktrees } from './repositories'
import { writeSettings } from './settings'

type Registration = { id: string; path: string }

function registrations(dir: string): Registration[] {
  const file = dir + '/projects.json'
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
}

export function registerProject(dir: string, input: string) {
  const path = repositoryRoot(input)
  if (!path) return 'invalid'
  const entries = registrations(dir)
  if (entries.some((item) => item.path === path)) return 'duplicate'
  writeSettings(dir + '/projects.json', [...entries, { id: crypto.randomUUID(), path }])
  return 'created'
}

export function registeredProjects(dir: string): Project[] {
  return registrations(dir).map(({ id, path }) => {
    const trees = worktrees(path)
    return {
      id,
      name: basename(path),
      repository: { kind: 'local', path },
      worktrees: trees[0]?.path === path ? trees : [],
      agents: [],
    }
  })
}
