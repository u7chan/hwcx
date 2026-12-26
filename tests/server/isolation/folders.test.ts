import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import {
  copyShownFolders,
  findWithheld,
  isWithheld,
  readFolders,
} from '../../../src/server/isolation/folders'

let root: string
let view: string

beforeEach(async () => {
  root = mkdtempSync(tmpdir() + '/hwcx-isolation-')
  view = mkdtempSync(tmpdir() + '/hwcx-isolation-view-')
  await Bun.$`git init -q ${root}`
  for (const path of [
    'README.md',
    '.gitignore',
    'apps/old/index.html',
    'apps/mine/index.html',
    'assets/logo.svg',
    'assets/.env',
    'assets/.env.example',
    'assets/node_modules/a/index.js',
    'assets/icons/a.svg',
    'assets/built/a.js',
  ])
    await Bun.write(root + '/' + path, path === '.gitignore' ? 'built\n' : path)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(view, { recursive: true, force: true })
})

async function filesIn(directory: string) {
  return (await Array.fromAsync(new Bun.Glob('**/*').scan({ cwd: directory, dot: true }))).sort()
}

test('Only the selected folders are copied, without secrets, packages, or ignored files', async () => {
  await copyShownFolders(root, view, {
    folder: 'apps/mine',
    shown: [
      { path: '', directOnly: true },
      { path: 'assets', directOnly: false },
    ],
  })
  expect(await filesIn(view)).toEqual([
    '.gitignore',
    'README.md',
    'assets/.env.example',
    'assets/icons/a.svg',
    'assets/logo.svg',
  ])
  expect(existsSync(view + '/apps/mine')).toBe(true)
  expect(existsSync(view + '/apps/old')).toBe(false)
})

test('A folder shown directly leaves out its subfolders', async () => {
  await copyShownFolders(root, view, {
    folder: 'apps/mine',
    shown: [{ path: 'assets', directOnly: true }],
  })
  expect(await filesIn(view)).toEqual(['assets/.env.example', 'assets/logo.svg'])
})

test('Showing everything still leaves out the edited folder and Git history', async () => {
  await copyShownFolders(root, view, {
    folder: 'apps/mine',
    shown: [{ path: '', directOnly: false }],
  })
  const files = await filesIn(view)
  expect(files).toContain('apps/old/index.html')
  expect(files.filter((path) => path.startsWith('apps/mine') || path.startsWith('.git/'))).toEqual(
    [],
  )
})

test('Links are copied as links so their targets stay hidden', async () => {
  symlinkSync('../apps/old/index.html', root + '/assets/link.html')
  await copyShownFolders(root, view, {
    folder: 'apps/mine',
    shown: [{ path: 'assets', directOnly: true }],
  })
  expect(existsSync(view + '/assets/link.html')).toBe(false)
})

test('Secrets and packages inside the edited folder are found', async () => {
  expect((await findWithheld(root, 'assets')).sort()).toEqual([
    'assets/.env',
    'assets/node_modules',
  ])
  expect(['.env', 'a/.env.local', '.git/HEAD', 'node_modules/a'].every(isWithheld)).toBe(true)
  expect(['.env.example', 'design-tokens.css', '.github/a.yml'].some(isWithheld)).toBe(false)
})

test('The folder tree counts only files that can be shown', async () => {
  const tree = await readFolders(root)
  expect(tree.files).toBe(2)
  expect(tree.folders.map(({ path }) => path)).toEqual(['apps', 'assets'])
  expect(tree.folders[1]).toMatchObject({ files: 2, folders: [{ path: 'assets/icons', files: 1 }] })
})
