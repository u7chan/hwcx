import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import {
  copyRegularFile,
  copyShownFolders,
  findWithheld,
  isWithheld,
  readFolders,
  requireRealFolder,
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

test('A file shown by itself does not bring files whose names start the same', async () => {
  await Bun.write(root + '/assets/logo.svg.bak', 'private')
  await copyShownFolders(root, view, {
    folder: 'apps/mine',
    shown: [{ path: 'assets/logo.svg', directOnly: true, file: true }],
  })
  expect(await filesIn(view)).toEqual(['assets/logo.svg'])
})

test('Every file of a large folder is copied', async () => {
  const names = Array.from({ length: 100 }, (_, index) => `many/${index}.txt`)
  await Promise.all(names.map((name) => Bun.write(root + '/' + name, name)))
  await copyShownFolders(root, view, {
    folder: 'apps/mine',
    shown: [{ path: 'many', directOnly: false }],
  })
  expect(await filesIn(view)).toEqual(names.sort())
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

test('Links are copied only when they point to a file that is also shown', async () => {
  symlinkSync('../apps/old/index.html', root + '/assets/hidden.html')
  symlinkSync('/etc/hostname', root + '/assets/outside')
  symlinkSync('../apps/old/through.svg', root + '/assets/shown.svg')
  symlinkSync('../../assets/logo.svg', root + '/apps/old/through.svg')
  await copyShownFolders(root, view, {
    folder: 'apps/mine',
    shown: [{ path: 'assets', directOnly: true }],
  })
  expect(readdirSync(view + '/assets').sort()).toEqual(['.env.example', 'logo.svg', 'shown.svg'])
  expect(readlinkSync(view + '/assets/shown.svg')).toBe('logo.svg')
  expect(readFileSync(view + '/assets/shown.svg', 'utf8')).toBe('assets/logo.svg')
})

test('A folder replaced by a link is never followed, even while Git still lists its files', async () => {
  const outside = view + '-outside'
  await Bun.write(outside + '/logo.svg', 'secret')
  await Bun.write(outside + '/icons/a.svg', 'secret')
  await Bun.$`git -C ${root} add assets`.quiet()
  renameSync(root + '/assets', root + '/moved')
  symlinkSync(outside, root + '/assets')
  await copyShownFolders(root, view, {
    folder: 'apps/mine',
    shown: [{ path: '', directOnly: false }],
  })
  expect((await filesIn(view)).filter((path) => path.startsWith('assets'))).toEqual([])
  expect(readFileSync(outside + '/logo.svg', 'utf8')).toBe('secret')
  expect((await readFolders(root)).folders.map(({ path }) => path)).toEqual(['apps', 'moved'])
  rmSync(outside, { recursive: true })
})

test('A file is copied only if it is still inside its own folder when opened', async () => {
  const outside = view + '-outside'
  await Bun.write(outside + '/logo.svg', 'secret')
  symlinkSync(outside, root + '/switched')
  symlinkSync(outside + '/logo.svg', root + '/assets/switched.svg')
  await Bun.$`mkfifo ${root}/assets/pipe`
  for (const path of ['switched/logo.svg', 'assets/switched.svg', 'assets/pipe', 'missing'])
    await copyRegularFile(root + '/' + path, view + '/' + path)
  expect(await filesIn(view)).toEqual([])
  await copyRegularFile(root + '/assets/logo.svg', view + '/assets/logo.svg')
  expect(readFileSync(view + '/assets/logo.svg', 'utf8')).toBe('assets/logo.svg')
  rmSync(outside, { recursive: true })
})

test('An edited folder reached through a link is refused', async () => {
  symlinkSync('old', root + '/apps/link')
  symlinkSync('apps', root + '/works')
  for (const folder of ['apps/link', 'works/old', 'apps/missing', 'README.md'])
    await expect(requireRealFolder(root, folder)).rejects.toThrow('フォルダーとして開けません')
  expect(await requireRealFolder(root, 'apps/old')).toEndWith('/apps/old')
})

test('Secrets and packages inside the edited folder are found', async () => {
  await Bun.write(root + '/assets/icons/.env.local', 'nested')
  symlinkSync('.env.example', root + '/assets/.env.link')
  const found = await findWithheld(root, 'assets')
  expect(found.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
    { path: 'assets/.env', isFolder: false },
    { path: 'assets/icons/.env.local', isFolder: false },
    { path: 'assets/node_modules', isFolder: true },
  ])
  for (const path of [
    '.env',
    '.ENV',
    '.envrc',
    'a/.env.local',
    '.env.example.local',
    '.git/HEAD',
    'node_modules/a',
  ])
    expect([path, isWithheld(path)]).toEqual([path, true])
  expect(['.env.example', 'design-tokens.css', '.github/a.yml'].some(isWithheld)).toBe(false)
})

test('The folder tree counts only files that can be shown', async () => {
  const tree = await readFolders(root)
  expect(tree.files).toBe(2)
  expect(tree.folders.map(({ path }) => path)).toEqual(['apps', 'assets'])
  expect(tree.folders[1]).toMatchObject({ files: 2, folders: [{ path: 'assets/icons', files: 1 }] })
})

test('A root link to a listed rule file can be shared with its target', async () => {
  symlinkSync('README.md', root + '/CLAUDE.md')
  symlinkSync('assets/.env', root + '/hidden')
  symlinkSync('/etc/hostname', root + '/outside')
  expect((await readFolders(root)).links).toEqual([{ name: 'CLAUDE.md', target: 'README.md' }])
  await copyShownFolders(root, view, {
    folder: 'work',
    shown: ['CLAUDE.md', 'README.md'].map((path) => ({ path, directOnly: true, file: true })),
  })
  expect(readlinkSync(view + '/CLAUDE.md')).toBe('README.md')
})
