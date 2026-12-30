import { rmSync, symlinkSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { linkedFile, linkedFileResponse } from '../../../src/server/conversation/linked-files'
import { withMentionedFiles } from '../../../src/server/conversation/mentioned-files'
import { workspacePage } from '../../../src/server/conversation/page-previews'
import { messagesInConversation, createSandbox, submit } from '../../helpers'

let dir: string
let cwd: string
beforeEach(async () => {
  dir = await createSandbox()
  cwd = dir + '/sandbox'
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('replies link readable text and downloads but not source code or missing files', async () => {
  for (const name of ['notes/計画.md', 'data.csv', 'app.ts', 'out.zip', 'report.pdf', '.env.json'])
    await Bun.write(cwd + '/' + name, 'x')
  await Bun.write(cwd + '/huge.log', 'x'.repeat(1024 * 1024 + 1))
  const message = await withMentionedFiles(
    { id: 'claude', cli: 'claude', cwd, name: '' },
    {
      role: 'assistant',
      text: `\`notes/計画.md\`、[data.csv](${cwd}/data.csv)、data.csv、app.ts、out.zip、report.pdf、huge.log、.env.json、none.txt`,
      timestampMs: null,
    },
  )
  expect(message.links).toEqual([
    { path: 'notes/計画.md', view: 'text' },
    { path: 'data.csv', view: 'text' },
    { path: 'out.zip', view: 'download' },
    { path: 'report.pdf', view: 'pdf' },
    { path: 'huge.log', view: 'download' },
  ])
  expect(await linkedFile(cwd, '../projects.json')).toBeNull()
})

test('workspace files download with their name only for a signed-in user', async () => {
  await Bun.write(cwd + "/docs/報告 (1)'s.csv", 'a,b')
  await Bun.write(cwd + '/report.pdf', '%PDF-1.7')
  await Bun.write(cwd + '/app.ts', 'code')
  await Bun.write(cwd + '/page.html', 'page')
  await Bun.write(cwd + '/.env.json', '{}')
  await Bun.write(dir + '/outside.txt', 'outside')
  symlinkSync(dir + '/outside.txt', cwd + '/escape.txt')
  symlinkSync(cwd + '/.env.json', cwd + '/env.json')
  const app = createApi(dir)
  const url = (path: string) =>
    '/conversation/workspace-files?' + new URLSearchParams({ agentId: 'codex', path })
  expect((await app.request(url("docs/報告 (1)'s.csv"))).status).toBe(401)
  const register = await submit(app, 'register')
  const headers = { cookie: register.headers.get('set-cookie')!.split(';')[0]! }
  const file = await app.request(url("docs/報告 (1)'s.csv"), { headers })
  expect(await file.text()).toBe('a,b')
  expect(file.headers.get('x-content-type-options')).toBe('nosniff')
  expect(file.headers.get('content-disposition')).toBe(
    "attachment; filename*=UTF-8''%E5%A0%B1%E5%91%8A%20%281%29%27s.csv",
  )
  const pdf = await app.request(url('report.pdf'), { headers })
  expect(pdf.headers.get('content-type')).toBe('application/pdf')
  expect(pdf.headers.get('content-disposition')).toBe("inline; filename*=UTF-8''report.pdf")
  const page = await app.request(url('page.html'), { headers })
  expect(await page.text()).toBe('page')
  expect(page.headers.get('content-disposition')).toStartWith('attachment;')
  const code = await app.request(url('app.ts'), { headers })
  expect(await code.text()).toBe('code')
  expect(code.headers.get('content-disposition')).toStartWith('attachment;')
  await Bun.write(cwd + '/.tool/ci.yml', 'tracked')
  expect((await app.request(url('.tool/ci.yml'), { headers })).status).toBe(404)
  await Bun.$`git -C ${cwd} add .tool/ci.yml`
  expect(await (await app.request(url('.tool/ci.yml'), { headers })).text()).toBe('tracked')
  await Bun.write(cwd + '/.github/ci.yml', 'shared')
  await Bun.write(cwd + '/.prettierrc', 'shared')
  for (const path of ['.github/ci.yml', '.prettierrc'])
    expect(await (await app.request(url(path), { headers })).text()).toBe('shared')
  for (const path of [
    '.git/config',
    '.env.json',
    'env.json',
    'escape.txt',
    '../outside.txt',
    'docs',
    '',
  ])
    expect((await app.request(url(path), { headers })).status).toBe(404)
})

test('credentials in an untracked .claude folder are neither linked, previewed nor served', async () => {
  const names = ['credentials.json', 'token.html', 'settings.json', 'page.html']
  for (const name of names) await Bun.write(cwd + '/.claude/' + name, name)
  const app = createApi(dir)
  const register = await submit(app, 'register')
  const headers = { cookie: register.headers.get('set-cookie')!.split(';')[0]! }
  const status = async (name: string) =>
    (
      await app.request(
        '/conversation/workspace-files?' +
          new URLSearchParams({ agentId: 'codex', path: '.claude/' + name }),
        { headers },
      )
    ).status
  for (const name of ['credentials.json', 'token.html']) {
    expect(await linkedFile(cwd, '.claude/' + name)).toBeNull()
    expect(await workspacePage(cwd, '.claude/' + name)).toBeNull()
    expect(await status(name)).toBe(404)
  }
  expect(await linkedFile(cwd, '.claude/settings.json')).toMatchObject({ view: 'text' })
  expect(await workspacePage(cwd, '.claude/page.html')).not.toBeNull()
  expect(await status('settings.json')).toBe(200)
  await Bun.$`git -C ${cwd} add .claude/credentials.json`
  expect(await linkedFile(cwd, '.claude/credentials.json')).toMatchObject({ view: 'text' })
  expect(await status('credentials.json')).toBe(200)
})

test('replies link audio that plays from any position', async () => {
  for (const name of ['speech.wav', 'song.mp3', 'bgm.mpeg'])
    await Bun.write(cwd + '/' + name, 'RIFF')
  const message = await withMentionedFiles(
    { id: 'claude', cli: 'claude', cwd, name: '' },
    { role: 'assistant', text: '`speech.wav` song.mp3 bgm.mpeg', timestampMs: null },
  )
  expect(message.links).toEqual([
    { path: 'speech.wav', view: 'audio' },
    { path: 'song.mp3', view: 'audio' },
    { path: 'bgm.mpeg', view: 'audio' },
  ])
  using server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) =>
      (await linkedFileResponse(cwd, new URL(request.url).pathname.slice(1)))!,
  })
  const bgm = await fetch(server.url + 'bgm.mpeg', { headers: { range: 'bytes=1-2' } })
  expect(bgm.status).toBe(206)
  expect(bgm.headers.get('content-type')).toBe('audio/mpeg')
  expect(await bgm.text()).toBe('IF')
})

test('temporary files are available only when named in the selected agent reply', async () => {
  const names = [
    'shot.png',
    'note.md',
    'report.pdf',
    'data.zip',
    'user.txt',
    '.hidden.txt',
    'other.txt',
    'page.html',
  ]
  for (const name of names) await Bun.write(dir + '/' + name, name)
  symlinkSync(dir + '/other.txt', dir + '/alias.txt')
  let text = `![画像](${dir}/shot.png) [メモ](file://${dir}/note.md) ${dir}/report.pdf ${dir}/data.zip ${dir}/page.html ${dir}/.hidden.txt ${dir}/alias.txt ${dir}/sandbox/../other.txt`
  const app = createApi(dir, {
    messages: messagesInConversation(dir, () => 'thread'),
    getHistory: async () => ({
      messages: [
        { role: 'user', text: dir + '/user.txt', timestampMs: null },
        { role: 'assistant', text, timestampMs: null },
      ],
      modelInfo: null,
      threadPrefix: 'thread',
      working: false,
      blocked: false,
    }),
  })
  const registration = await submit(app, 'register')
  const headers = { cookie: registration.headers.get('set-cookie')!.split(';')[0]! }
  const read = () => app.request('/conversation/history?agentId=claude', { headers })
  const file = (name: string, agentId = 'claude') =>
    app.request(
      '/conversation/workspace-files?' + new URLSearchParams({ agentId, path: dir + '/' + name }),
      { headers },
    )
  expect((await file('note.md')).status).toBe(404)
  const { messages } = await (await read()).json()
  expect(messages[1].links).toEqual([
    { path: dir + '/note.md', view: 'text' },
    { path: dir + '/report.pdf', view: 'pdf' },
    { path: dir + '/data.zip', view: 'download' },
    { path: dir + '/page.html', view: 'page' },
  ])
  const image = messages[1].images[0].slice(4)
  expect((await app.request(image)).status).toBe(401)
  expect(await (await app.request(image, { headers })).text()).toBe('shot.png')
  expect(await (await file('note.md')).text()).toBe('note.md')
  expect((await file('note.md', 'codex')).status).toBe(404)
  for (const name of ['user.txt', '.hidden.txt', 'other.txt', 'alias.txt', 'sandbox/../other.txt'])
    expect((await file(name)).status).toBe(404)
  rmSync(dir + '/note.md')
  symlinkSync(dir + '/other.txt', dir + '/note.md')
  expect((await file('note.md')).status).toBe(404)
  text = 'new conversation'
  await read()
  expect((await file('report.pdf')).status).toBe(404)
  expect((await app.request(image, { headers })).status).toBe(404)
})
