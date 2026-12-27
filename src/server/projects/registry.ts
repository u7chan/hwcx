import { lstatSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import type { FavoritePrompt } from '../../shared/favorite-prompt'
import type { FavoritePath, Project, Worktree } from '../../shared/project'
import {
  detailedWorktrees,
  originUrl,
  repositoryRoot,
  worktreeBase,
  worktreeSummary,
} from './repositories'
import { reorder } from '../order'
import { readSettings, writeSettings } from '../settings'

type Registration = {
  id: string
  path: string
  favoritePaths?: string[]
  favoritePrompts?: FavoritePrompt[]
}

function registrations(dir: string): Registration[] {
  return readSettings(dir + '/projects.json', [])
}

function registration(dir: string, id: string) {
  return registrations(dir).find((item) => item.id === id)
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

function isInWorktree(worktreePath: string, path: string) {
  try {
    const root = realpathSync(worktreePath)
    const entry = join(root, path).replace(/\/$/, '')
    const parent = realpathSync(dirname(entry))
    if (parent !== root && !parent.startsWith(root + sep)) return false
    return lstatSync(entry).isDirectory() === path.endsWith('/')
  } catch {
    return false
  }
}

function locateFavoritePaths(paths: string[], trees: Worktree[]): FavoritePath[] {
  return paths.map((path) => ({
    path,
    worktreeIds: trees
      .filter((tree) => tree.available && isInWorktree(tree.path, path))
      .map((tree) => tree.id),
  }))
}

function ownWorktrees(path: string) {
  const trees = detailedWorktrees(path)
  return trees[0]?.path === path ? trees : []
}

export function registeredWorktrees(dir: string, id: string) {
  const project = registration(dir, id)
  return project && ownWorktrees(project.path)
}

export function worktreeLocations(dir: string) {
  return registrations(dir).flatMap(({ id: projectId, path }) =>
    ownWorktrees(path).map((tree) => ({ projectId, worktreeId: tree.id, path: tree.path })),
  )
}

function checkout({ id, path }: Registration) {
  const trees = ownWorktrees(path)
  return { id, worktrees: trees, worktreeBase: trees.length ? worktreeBase(path) : undefined }
}

export type ProjectCheckout = ReturnType<typeof checkout>

export function projectCheckout(dir: string, id: string) {
  const project = registration(dir, id)
  return project && checkout(project)
}

function toProject(project: Registration): Project {
  const { path, favoritePaths = [], favoritePrompts = [] } = project
  const { id, worktrees, worktreeBase } = checkout(project)
  const url = worktrees.length ? originUrl(path) : undefined
  return {
    id,
    name: basename(path),
    repository: url
      ? { kind: 'remote', url }
      : { kind: 'local', path, displayPath: displayPath(path) },
    worktreeBase,
    worktrees: worktrees.map(worktreeSummary),
    favoritePaths: locateFavoritePaths(favoritePaths, worktrees),
    favoritePrompts,
    agents: [],
  }
}

export function registeredProjects(dir: string) {
  return registrations(dir).map(toProject)
}

export function projectNames(dir: string) {
  return registrations(dir).map(({ id, path }) => ({ id, name: basename(path) }))
}

export function isRegisteredProject(dir: string, id: string) {
  return !!registration(dir, id)
}

export function registeredProjectId(dir: string, path: string) {
  return registrations(dir).find((item) => item.path === path)?.id
}

export function registeredPaths(dir: string) {
  return registrations(dir).map((item) => item.path)
}

export function readFavoritePaths(dir: string, id: string) {
  const project = registration(dir, id)
  return project && locateFavoritePaths(project.favoritePaths ?? [], ownWorktrees(project.path))
}

function updateFavoritePaths(dir: string, id: string, update: (paths: string[]) => string[]) {
  const entries = registrations(dir)
  const project = entries.find((item) => item.id === id)
  if (!project) return
  project.favoritePaths = update(project.favoritePaths ?? [])
  writeSettings(dir + '/projects.json', entries)
  return locateFavoritePaths(project.favoritePaths, ownWorktrees(project.path))
}

export function addFavoritePath(dir: string, id: string, path: string) {
  return updateFavoritePaths(dir, id, (paths) => [...new Set([...paths, path])])
}

export function removeFavoritePaths(dir: string, id: string, removed: string[]) {
  return updateFavoritePaths(dir, id, (paths) => paths.filter((path) => !removed.includes(path)))
}

export function readFavoritePrompts(dir: string, id: string) {
  const project = registration(dir, id)
  return project && (project.favoritePrompts ?? [])
}

export function writeFavoritePrompts(dir: string, id: string, favoritePrompts: FavoritePrompt[]) {
  writeSettings(
    dir + '/projects.json',
    registrations(dir).map((item) => (item.id === id ? { ...item, favoritePrompts } : item)),
  )
}

export function unregisterProject(dir: string, id: string) {
  const entries = registrations(dir)
  const remaining = entries.filter((item) => item.id !== id)
  if (remaining.length === entries.length) return false
  writeSettings(dir + '/projects.json', remaining)
  return true
}

export function reorderProjects(dir: string, ids: string[]) {
  const reordered = reorder(registrations(dir), ids)
  if (!reordered) return false
  writeSettings(dir + '/projects.json', reordered)
  return true
}
