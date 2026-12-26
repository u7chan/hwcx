import { expect, test } from 'bun:test'
import {
  foldersWithFiles,
  rootChoice,
  selectionOf,
  toShownFolders,
} from '../../../src/client/projects/folder-selection'
import type { Folder } from '../../../src/shared/isolation'

const folder = (path: string, files: number, folders: Folder[] = []): Folder => ({
  name: path.split('/').at(-1)!,
  path,
  files,
  folders,
})

const root = folder('', 2, [
  folder('apps', 0, [folder('apps/old', 1), folder('apps/mine', 3)]),
  folder('assets', 1, [folder('assets/icons', 4)]),
])

root.fileNames = ['AGENTS.md', 'README.md']

test('Individual root file permission cannot include another file or a folder of the same name', () => {
  const shown = new Set(['/AGENTS.md'])
  expect(rootChoice(root, shown, '')).toBe('custom')
  expect(toShownFolders(root, shown, '')).toEqual([
    { path: 'AGENTS.md', directOnly: true, file: true },
  ])
  expect(toShownFolders(folder('AGENTS.md', 1), shown, '')).toEqual([])
})

test('Choosing only the root files keeps every subfolder hidden', () => {
  const shown = new Set(['/AGENTS.md', '/README.md'])
  expect(rootChoice(root, shown, 'apps/new')).toBe('direct')
  expect(toShownFolders(root, shown, 'apps/new')).toEqual([
    { path: 'AGENTS.md', directOnly: true, file: true },
    { path: 'README.md', directOnly: true, file: true },
  ])
})

test('A fully selected folder is sent as one entry and a partial one by its parts', () => {
  expect(toShownFolders(root, new Set(['assets', 'assets/icons']), '')).toEqual([
    { path: 'assets', directOnly: false },
  ])
  expect(toShownFolders(root, new Set(['assets']), '')).toEqual([
    { path: 'assets', directOnly: true },
  ])
  expect(selectionOf(root, new Set(['assets']), '')).toBe('some')
  expect(rootChoice(root, new Set(['assets']), '')).toBe('custom')
})

test('A folder that contains the edited one is never sent as a whole', () => {
  const all = new Set(foldersWithFiles(root, 'apps/mine'))
  expect(all.has('apps/mine')).toBe(false)
  expect(rootChoice(root, all, 'apps/mine')).toBe('all')
  expect(toShownFolders(root, all, 'apps/mine')).toEqual([
    { path: 'AGENTS.md', directOnly: true, file: true },
    { path: 'README.md', directOnly: true, file: true },
    { path: 'apps/old', directOnly: false },
    { path: 'assets', directOnly: false },
  ])
})

test('Root links require both names and only follow selected targets', () => {
  const linked = {
    ...root,
    links: [
      { name: 'CLAUDE.md', target: 'AGENTS.md' },
      { name: 'icon.svg', target: 'assets/icons/icon.svg' },
    ],
  }
  const paths = (keys: string[]) =>
    toShownFolders(linked, new Set(keys), '').map((item) => item.path)
  expect(paths(['/CLAUDE.md'])).toEqual([])
  expect(paths(['/AGENTS.md'])).toEqual(['AGENTS.md'])
  expect(paths(['/AGENTS.md', '/README.md', '/CLAUDE.md', '/icon.svg'])).toEqual([
    'AGENTS.md',
    'README.md',
    'CLAUDE.md',
  ])
  expect(paths(foldersWithFiles(linked, ''))).toContain('icon.svg')
})
