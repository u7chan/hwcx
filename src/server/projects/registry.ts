import { homedir } from 'node:os'
import { basename, sep } from 'node:path'
import type { Project } from '../../shared/project'
import { originUrl, repositoryRoot, worktreeBase, worktrees } from './repositories'
import { readSettings, writeSettings } from '../settings'

type Registration = { id: string; path: string }

function registrations(dir: string): Registration[] {
  return readSettings(dir + '/projects.json', [])
}

export function registerProject(dir: string, input: string) {
  const path = repositoryRoot(input)
  if (!path) return 'invalid'
  const entries = registrations(dir)
  if (entries.some((item) => item.path === path)) return 'duplicate'
  writeSettings(dir + '/projects.json', [...entries, { id: crypto.randomUUID(), path }])
  return 'created'
}

export function displayPath(path: string, home = homedir()) {
  return path === home || path.startsWith(home + sep) ? '~' + path.slice(home.length) : path
}

function toProject({ id, path }: Registration): Project {
  const trees = worktrees(path)
  const url = trees[0]?.path === path && originUrl(path)
  return {
    id,
    name: basename(path),
    repository: url
      ? { kind: 'remote', url }
      : { kind: 'local', path, displayPath: displayPath(path) },
    worktreeBase: trees[0]?.path === path ? worktreeBase(path) : undefined,
    worktrees: trees[0]?.path === path ? trees : [],
    agents: [],
  }
}

export function registeredProjects(dir: string) {
  return registrations(dir).map(toProject)
}

export function registeredProject(dir: string, id: string) {
  const registration = registrations(dir).find((item) => item.id === id)
  return registration && toProject(registration)
}

export function isRegisteredProject(dir: string, id: string) {
  return registrations(dir).some((item) => item.id === id)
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

export function reorderProjects(dir: string, ids: string[]) {
  const entries = registrations(dir)
  const reordered = ids.flatMap((id) => entries.filter((item) => item.id === id))
  if (reordered.length !== entries.length || new Set(ids).size !== ids.length) return false
  writeSettings(dir + '/projects.json', reordered)
  return true
}
