import { mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { crc32, inflateRawSync } from 'node:zlib'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import type { WorkspaceFile } from '../../../src/server/conversation/workspace-tree'
import { createSandbox, submit } from '../../helpers'

let dir: string
let cwd: string
let app: ReturnType<typeof createApi> | undefined
let cookie: string | undefined
beforeEach(async () => {
  dir = await createSandbox()
  cwd = dir + '/sandbox'
  app = cookie = undefined
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const git = (...args: string[]) =>
  Bun.$`git -C ${cwd} -c user.name=test -c user.email=test@example.org -c protocol.file.allow=always ${args}`.quiet()

async function write(...paths: string[]) {
  for (const path of paths) await Bun.write(cwd + '/' + path, path)
}

async function read(path: string) {
  app ??= createApi(dir)
  cookie ??= (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  return app.request(path, { headers: { cookie } })
}

async function listFiles() {
  const response = await read('/conversation/workspace-tree?agentId=codex')
  const { files } = await response.json()
  return Object.fromEntries(
    files.map(({ path, change, added, removed, ignored, withheld, folder }: WorkspaceFile) => [
      folder ? path + '/' : path,
      [change, added !== undefined && `+${added} -${removed}`, ignored && 'gray', withheld]
        .filter(Boolean)
        .join(' '),
    ]),
  )
}

const readDiff = (path: string) =>
  read('/conversation/workspace-diff?' + new URLSearchParams({ agentId: 'codex', path }))

test('the file list marks changes and names withheld files without listing folders', async () => {
  await Bun.write(cwd + '/.gitignore', 'dist/\n.venv/\n*.log\n')
  await write(
    'same.ts',
    'docs/計画 1.md',
    'gone.ts',
    'staged-gone.ts',
    'old.ts',
    '.github/ci.yml',
    '.tool/a.json',
  )
  await git('add', '-A')
  await git('commit', '-qm', 'first')
  await Bun.write(cwd + '/docs/計画 1.md', 'changed')
  rmSync(cwd + '/gone.ts')
  await git('rm', '-q', 'staged-gone.ts')
  await git('mv', 'old.ts', 'renamed.ts')
  await write('added.ts', 'new/one.ts', 'dist/out.js', '.env', 'new/.secret/key')
  await write('new/.secret/deep/key', '.tool/b.json', '.github/new.yml', 'new/.gitattributes')
  await write(
    'same.log',
    'token.log',
    '.prettierrc',
    '.tool/c.log',
    '.cache/a',
    '.cache/b.log',
    '.venv/pyvenv.cfg',
    'dist/.git-keep/x',
  )
  await git('add', 'added.ts')
  expect(await listFiles()).toEqual({
    '.cache/': 'U hidden',
    '.env': 'U credential',
    '.github/ci.yml': '',
    '.github/new.yml': 'U',
    '.gitignore': '',
    '.tool/a.json': '',
    '.prettierrc': 'U',
    '.tool/b.json': 'U hidden',
    '.tool/c.log': 'gray hidden',
    '.venv/': 'gray hidden',
    'added.ts': 'A +1 -0',
    'dist/': 'gray',
    'docs/計画 1.md': 'M +1 -1',
    'gone.ts': 'D +0 -1',
    'new/.gitattributes': 'U',
    'new/.secret/': 'U hidden',
    'new/one.ts': 'U',
    'old.ts': 'D +0 -1',
    'renamed.ts': 'A +1 -0',
    'same.log': 'gray',
    'same.ts': '',
    'staged-gone.ts': 'D +0 -1',
    'token.log': 'gray credential',
  })
})

test('an ignored folder lists its direct entries while withholding hidden folders and credentials', async () => {
  await Bun.write(cwd + '/.gitignore', 'dist/\n.venv/\n')
  await write(
    '.env',
    '.secret/client-a/key',
    '.venv/pyvenv.cfg',
    'dist/melody.json',
    'dist/sub/nested.json',
    'dist/.cache/a',
    'dist/.env',
    'dist/token.json',
  )
  symlinkSync('../.env', cwd + '/dist/link-env.txt')
  symlinkSync('../.secret/client-a', cwd + '/dist/link-secret')
  symlinkSync(dir, cwd + '/dist/link-outside')
  symlinkSync('none', cwd + '/dist/link-broken')
  symlinkSync('dist', cwd + '/dist-link')
  const listFolder = async (path: string) =>
    read('/conversation/workspace-tree?' + new URLSearchParams({ agentId: 'codex', path }))
  const body = await (await listFolder('dist/')).text()
  expect(body).not.toContain('client-a')
  const { files } = JSON.parse(body) as { files: WorkspaceFile[] }
  expect(
    Object.fromEntries(
      files.map(({ path, ignored, withheld, folder, link }) => [
        folder ? path + '/' : path,
        [ignored && 'gray', withheld, typeof link === 'string' ? link : link?.folder]
          .filter(Boolean)
          .join(' '),
      ]),
    ),
  ).toEqual({
    'dist/.cache/': 'gray hidden',
    'dist/.env': 'gray credential',
    'dist/link-broken': 'gray broken',
    'dist/link-env.txt': 'gray credential',
    'dist/link-outside': 'gray outside',
    'dist/link-secret': 'gray unlisted',
    'dist/melody.json': 'gray',
    'dist/sub/': 'gray',
    'dist/token.json': 'gray credential',
  })
  const sub = await (await listFolder('dist/sub/')).json()
  expect(sub.files).toEqual([{ path: 'dist/sub/nested.json', ignored: true }])
  for (const path of ['.git/', '.venv/', '.secret/', 'dist/.cache/', 'dist-link/', 'none/', '../'])
    expect((await listFolder(path)).status).toBe(404)
  for (const path of ['dist', '/', '']) expect((await listFolder(path)).status).toBe(400)
})

test('an untracked .claude folder opens except for its credentials', async () => {
  await write('.claude/skills/review/SKILL.md', '.claude/.credentials.json', '.claude/.cache/a')
  expect(await listFiles()).toEqual({
    '.claude/.cache/': 'U hidden',
    '.claude/.credentials.json': 'U credential',
    '.claude/skills/review/SKILL.md': 'U',
  })
  const open = (path: string) =>
    read('/conversation/workspace-files?' + new URLSearchParams({ agentId: 'codex', path }))
  const skill = '.claude/skills/review/SKILL.md'
  expect(await (await open(skill)).text()).toBe(skill)
  for (const path of ['.claude/.credentials.json', '.claude/.cache/a'])
    expect((await open(path)).status).toBe(404)
})

test('the file list tells where links to folders lead', async () => {
  await write('.agents/skills/review.md', 'docs/a.md', '.secret/key')
  symlinkSync('../.agents/skills', cwd + '/docs/skills')
  symlinkSync('.', cwd + '/whole')
  symlinkSync('docs/a.md', cwd + '/file.md')
  symlinkSync('none', cwd + '/broken')
  symlinkSync(dir, cwd + '/outside')
  await git('add', '.agents', 'docs')
  await git('commit', '-qm', 'first')
  symlinkSync('docs', cwd + '/untracked')
  const { files } = await (await read('/conversation/workspace-tree?agentId=codex')).json()
  const links = files.filter(({ link }: WorkspaceFile) => link)
  expect(Object.fromEntries(links.map(({ path, link }: WorkspaceFile) => [path, link]))).toEqual({
    'docs/skills': { folder: '.agents/skills' },
    broken: 'broken',
    outside: 'outside',
    untracked: { folder: 'docs' },
    whole: { folder: '' },
  })
})

test('links into withheld or unlisted folders never name what the list hides', async () => {
  await Bun.write(cwd + '/.gitignore', 'dist/\n')
  await write('.secret/client-a/docs/key', 'dist/client-b/out.js')
  mkdirSync(cwd + '/client-c')
  symlinkSync('.secret/client-a/docs', cwd + '/hidden')
  symlinkSync('dist/client-b', cwd + '/ignored')
  symlinkSync('client-c', cwd + '/empty')
  const body = await (await read('/conversation/workspace-tree?agentId=codex')).text()
  const links = JSON.parse(body).files.filter(({ link }: WorkspaceFile) => link)
  expect(Object.fromEntries(links.map(({ path, link }: WorkspaceFile) => [path, link]))).toEqual({
    empty: 'unlisted',
    hidden: { folder: '.secret' },
    ignored: { folder: 'dist' },
  })
  expect(body).not.toContain('client-')
})

test('the file list marks conflicts once and leaves out nested repositories', async () => {
  await write('shared.ts')
  await git('add', '-A')
  await git('commit', '-qm', 'first')
  await git('switch', '-qc', 'topic')
  await Bun.write(cwd + '/shared.ts', 'topic')
  await git('commit', '-qam', 'topic')
  await git('switch', '-q', 'main')
  await Bun.write(cwd + '/shared.ts', 'main')
  await git('commit', '-qam', 'main')
  await git('merge', 'topic').nothrow()
  mkdirSync(cwd + '/nested')
  await Bun.$`git init -q ${cwd}/nested`
  await Bun.$`git -C ${cwd}/nested -c user.name=test -c user.email=test@example.org commit -qm nested --allow-empty`
  expect(await listFiles()).toEqual({ 'shared.ts': '! +5 -1' })
})

test('a worktree opens its files without an agent and refuses unknown worktrees', async () => {
  await write('same.ts')
  await Bun.write(dir + '/agents.json', '[]')
  const tree = new URLSearchParams({ projectId: 'sandbox', worktreeId: 'main' })
  const listed = await (await read('/conversation/workspace-tree?' + tree)).json()
  expect(listed.files.map((file: WorkspaceFile) => file.path)).toEqual(['same.ts'])
  const file = await read('/conversation/workspace-files?' + tree + '&path=same.ts')
  expect(await file.text()).toBe('same.ts')
  for (const query of ['projectId=sandbox&worktreeId=other', 'projectId=other&worktreeId=main', ''])
    expect((await read('/conversation/workspace-tree?' + query)).status).toBe(400)
})

test('the file list and diffs need a signed-in user', async () => {
  for (const path of ['workspace-tree?agentId=codex', 'workspace-diff?agentId=codex&path=a'])
    expect((await createApi(dir).request('/conversation/' + path)).status).toBe(401)
})

test('a diff covers staged, unstaged and deleted text since the last commit', async () => {
  await Bun.write(
    cwd + '/計画.md',
    '日本語の見出しがとても長く続いていく行です。'.repeat(3) + '\na\nb\nc\nd\ne\n',
  )
  await write('gone.ts')
  await Bun.write(cwd + '/legacy.txt', new Uint8Array([0x93, 0xfa, 0x0a]))
  await git('add', '-A')
  expect(await (await readDiff('gone.ts')).text()).toContain('+gone.ts')
  await git('commit', '-qm', 'first')
  const text = await Bun.file(cwd + '/計画.md').text()
  await Bun.write(cwd + '/計画.md', text.replace('d\n', 'D\n'))
  await git('add', '-A')
  await Bun.write(cwd + '/計画.md', text.replace('d\ne\n', 'D\nE\n'))
  rmSync(cwd + '/gone.ts')
  await Bun.write(cwd + '/legacy.txt', new Uint8Array([0x96, 0x7b, 0x0a]))
  const diff = await readDiff('計画.md')
  expect(await diff.text()).toBe('@@ -2,5 +2,5 @@\n a\n b\n c\n-d\n-e\n+D\n+E\n')
  expect(diff.headers.get('content-type')).toStartWith('text/plain')
  expect(await (await readDiff('gone.ts')).text()).toContain('-gone.ts')
  const legacy = Buffer.from(await (await readDiff('legacy.txt')).arrayBuffer()).toString('latin1')
  expect(legacy).toBe('@@ -1 +1 @@\n-\x93\xfa\n+\x96\x7b\n')
})

test('a diff never reads untracked files or files outside the workspace', async () => {
  await write('same.ts', 'image.bin')
  await git('add', '-A')
  await git('commit', '-qm', 'first')
  await write('.env', 'new.ts')
  await Bun.write(cwd + '/image.bin', new Uint8Array([0, 1, 2]))
  for (const path of ['same.ts', '.env', 'new.ts', 'none.ts', 'image.bin'])
    expect(await (await readDiff(path)).text()).toBe('')
  expect((await readDiff('../projects.json')).status).toBe(503)
  expect((await readDiff('')).status).toBe(400)
  await Bun.write(cwd + '/same.ts', 'x\n'.repeat(600000))
  expect((await readDiff('same.ts')).status).toBe(413)
})

test('a folder downloads as a zip of its readable files', async () => {
  await Bun.write(cwd + '/.gitignore', 'dist/\n.venv/\n*.log\n')
  await write('docs/計画 1.md', 'docs/gone.md', 'docs/sub/same.ts', 'docs-other/a.ts')
  await git('add', '-A')
  await git('commit', '-qm', 'first')
  rmSync(cwd + '/docs/gone.md')
  await write(
    'docs/.env',
    'docs/dist/out.js',
    'docs/dist/sub/data.json',
    'docs/dist/.env',
    'docs/dist/token.json',
    'docs/dist/.cache/x',
    'docs/debug.log',
    'docs/.secret/key',
    '.venv/pyvenv.cfg',
  )
  await Bun.write(dir + '/outside.txt', 'outside')
  symlinkSync(cwd + '/docs/.env', cwd + '/docs/innocent.txt')
  symlinkSync(cwd + '/docs/.env', cwd + '/docs/dist/env-link.json')
  symlinkSync(cwd + '/docs/dist/token.json', cwd + '/docs/dist/token-link.json')
  symlinkSync(dir + '/outside.txt', cwd + '/docs/dist/escape.txt')
  symlinkSync(cwd + '/docs', cwd + '/docs/dist/loop')
  await Bun.write(cwd + '/docs/sub/same.ts', 'x'.repeat(5000))
  const download = (path: string) =>
    read('/conversation/workspace-folders?' + new URLSearchParams({ agentId: 'codex', path }))
  const response = await download('docs/')
  expect(response.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''docs.zip")
  expect(zipContents(Buffer.from(await response.arrayBuffer()))).toEqual({
    'docs/debug.log': 'docs/debug.log',
    'docs/sub/same.ts': 'x'.repeat(5000),
    'docs/計画 1.md': 'docs/計画 1.md',
  })
  const distZip = await download('docs/dist/')
  expect(distZip.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''dist.zip")
  expect(zipContents(Buffer.from(await distZip.arrayBuffer()))).toEqual({
    'dist/out.js': 'docs/dist/out.js',
    'dist/sub/data.json': 'docs/dist/sub/data.json',
  })
  const distSubZip = await download('docs/dist/sub/')
  expect(distSubZip.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''sub.zip")
  expect(zipContents(Buffer.from(await distSubZip.arrayBuffer()))).toEqual({
    'sub/data.json': 'docs/dist/sub/data.json',
  })
  for (const path of ['docs/dist/.cache/', 'docs/.secret/', '.venv/', 'none/', '../'])
    expect((await download(path)).status).toBe(404)
  for (const path of ['', '/', 'docs']) expect((await download(path)).status).toBe(400)
})

function zipContents(zip: Buffer) {
  const end = zip.length - 22
  const contents: Record<string, string> = {}
  let at = zip.readUInt32LE(end + 16)
  for (let count = zip.readUInt16LE(end + 10); count > 0; count--) {
    const nameLength = zip.readUInt16LE(at + 28)
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
    const start = zip.readUInt32LE(at + 42) + 30 + nameLength
    const content = inflateRawSync(zip.subarray(start, start + zip.readUInt32LE(at + 20)))
    expect(crc32(content)).toBe(zip.readUInt32LE(at + 16))
    contents[name] = content.toString()
    at += 46 + nameLength
  }
  return contents
}
