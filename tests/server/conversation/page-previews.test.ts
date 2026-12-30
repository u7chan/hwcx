import { rmSync, symlinkSync } from 'node:fs'
import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { createServer } from '../../../src/server/app'
import { createApi } from '../../../src/server/api'
import { PagePreviews, previewRoutes } from '../../../src/server/conversation/page-previews'
import { messagesInConversation, authorized, createSandbox, submit } from '../../helpers'

let dir: string
let cwd: string
beforeEach(async () => {
  dir = await createSandbox()
  cwd = dir + '/sandbox'
})
afterEach(() => {
  jest.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

async function openServer() {
  const { fetch } = createServer(dir)
  const server = { requestIP: () => null, timeout() {}, upgrade: () => false }
  const request = async (path: string, init?: RequestInit) =>
    (await fetch(new Request('http://localhost' + path, init), server as never))!
  const json = (body: object, cookie = '') => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: 'http://localhost', cookie },
    body: JSON.stringify(body),
  })
  const registered = await request('/api/auth/register', json({ pin: '012345' }))
  const cookie = registered.headers.get('set-cookie')!.split(';')[0]!
  const open = (path: unknown, session = cookie) =>
    request('/api/conversation/previews?agentId=codex', json({ path }, session))
  const logout = () => request('/api/auth/logout', json({}, cookie))
  return { request, open, logout }
}

test('a preview serves the page and its relative web files in isolation without a session', async () => {
  await Bun.write(cwd + '/mock/案 1.html', '<link href="style.css"><img src="../logo.svg">')
  await Bun.write(cwd + '/mock/style.css', 'body{}')
  await Bun.write(cwd + '/logo.svg', '<svg/>')
  const { request, open } = await openServer()
  expect((await open('mock/案 1.html', '')).status).toBe(401)
  const { url } = (await (await open('mock/案 1.html')).json()) as { url: string }
  expect(url).toMatch(/^\/preview\/[\w-]{43}\/mock\/%E6%A1%88%201\.html$/)
  const page = await request(url)
  expect(page.headers.get('content-type')).toContain('text/html')
  expect(page.headers.get('referrer-policy')).toBe('no-referrer')
  const policy = page.headers.get('content-security-policy')
  expect(policy).toContain('sandbox allow-scripts')
  expect(policy).not.toContain('allow-same-origin')
  expect(await page.text()).toBe('<link href="style.css"><img src="../logo.svg">')
  const base = url.slice(0, url.indexOf('/mock/'))
  const style = await request(base + '/mock/style.css')
  expect(style.headers.get('content-type')).toContain('text/css')
  expect(style.headers.get('access-control-allow-origin')).toBe('*')
  expect((await request(base + '/logo.svg')).headers.get('content-security-policy')).toBe(policy)
})

test('a preview rejects hidden, unlisted and outside files', async () => {
  await Bun.write(cwd + '/index.html', 'page')
  await Bun.write(cwd + '/.env', 'SECRET=1')
  await Bun.write(cwd + '/.hidden/page.html', 'hidden')
  await Bun.write(cwd + '/credentials.json', '{}')
  await Bun.write(dir + '/outside.html', 'outside')
  symlinkSync(dir + '/outside.html', cwd + '/escape.html')
  symlinkSync(cwd + '/.env', cwd + '/env.html')
  symlinkSync(cwd + '/.hidden', cwd + '/shown')
  const { request, open } = await openServer()
  const blocked = [
    '.env',
    '.git/config',
    '.hidden/page.html',
    'credentials.json',
    '../outside.html',
    dir + '/outside.html',
    'escape.html',
    'env.html',
    'shown/page.html',
    'missing.html',
  ]
  for (const path of blocked) expect((await open(path)).status).toBe(404)
  expect((await open(null)).status).toBe(400)
  const { url } = (await (await open('index.html')).json()) as { url: string }
  const base = url.slice(0, -'index.html'.length)
  for (const path of blocked)
    expect((await request(base + encodeURIComponent(path))).status).toBe(404)
  expect((await request('/preview/unknown/index.html')).status).toBe(404)
})

test('a preview rewrites only readable file:// images', async () => {
  await Bun.write(cwd + '/img/犬.png', 'dog')
  await Bun.write(dir + '/outside.png', 'outside')
  const threadId = crypto.randomUUID()
  const codexHome = process.env.CODEX_HOME || process.env.HOME + '/.codex'
  const generated = `file://${codexHome}/generated_images/${threadId}/cat.png`
  const sources = [
    `file://${cwd}/img/${encodeURIComponent('犬')}.png`,
    generated,
    `file://${dir}/outside.png`,
    'https://example.com/a.png',
  ]
  await Bun.write(cwd + '/index.html', sources.map((src) => `<img src="${src}">`).join(''))
  const { request, open } = await openServer()
  const { url } = (await (await open('index.html')).json()) as { url: string }
  const base = url.slice(0, -'index.html'.length)
  const html = await (await request(url)).text()
  const rewritten = [...html.matchAll(/src="([^"]+)"/g)].map((match) => match[1])
  expect(rewritten).toEqual([
    `${base}img/%E7%8A%AC.png`,
    `${base}.generated/${threadId}/cat.png`,
    sources[2],
    sources[3],
  ])
  expect(await (await request(rewritten[0]!)).text()).toBe('dog')
  expect((await request(rewritten[1]!)).status).toBe(404)
})

test('a preview ends after an hour or on logout and reopens with a new address', async () => {
  await Bun.write(cwd + '/index.html', 'page')
  const { request, open, logout } = await openServer()
  const openUrl = async () => ((await (await open('index.html')).json()) as { url: string }).url
  const first = await openUrl()
  jest.useFakeTimers({ now: Date.now() + 60 * 60 * 1000 + 1 })
  expect((await request(first)).status).toBe(404)
  const second = await openUrl()
  expect(second).not.toBe(first)
  expect((await request(second)).status).toBe(200)
  await logout()
  expect((await request(second)).status).toBe(404)
})

test('replies list the existing pages they mention once', async () => {
  await Bun.write(cwd + '/cat.html', 'cat')
  await Bun.write(cwd + '/mock/index.html', 'mock')
  const text = `[cat.html](file://${cwd}/cat.html) と \`mock/index.html\`、missing.html、cat.html.bak`
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: [
        { role: 'user', text, timestampMs: null },
        { role: 'assistant', text, timestampMs: null },
      ],
      modelInfo: null,
      threadPrefix: crypto.randomUUID(),
      working: false,
      blocked: false,
    }),
  })
  const first = await authorized(app, '/conversation/history?agentId=claude')
  const { messages } = (await first.json()) as { messages: { links?: object[] }[] }
  expect(messages.map((message) => message.links)).toEqual([
    undefined,
    [
      { path: 'cat.html', view: 'page' },
      { path: 'mock/index.html', view: 'page' },
    ],
  ])
})

test('a temporary HTML preview grants access only to the named page', async () => {
  const previews = new PagePreviews()
  const pages = previewRoutes(previews)
  const path = dir + '/demo.html'
  await Bun.write(path, '<h1>demo</h1>')
  await Bun.write(dir + '/other.html', 'other')
  await Bun.write(cwd + '/style.css', 'body{}')
  const app = createApi(dir, {
    previews,
    messages: messagesInConversation(dir, () => 'thread'),
    getHistory: async () => ({
      messages: [{ role: 'assistant', text: path, timestampMs: null }],
      modelInfo: null,
      threadPrefix: 'thread',
      working: false,
      blocked: false,
    }),
  })
  const registration = await submit(app, 'register')
  const headers = {
    cookie: registration.headers.get('set-cookie')!.split(';')[0]!,
    origin: 'http://localhost',
    'Content-Type': 'application/json',
  }
  await app.request('/conversation/history?agentId=codex', { headers })
  const open = (path: string) =>
    app.request('/conversation/previews?agentId=codex', {
      method: 'POST',
      headers,
      body: JSON.stringify({ path }),
    })
  expect((await open(dir + '/other.html')).status).toBe(404)
  const { url } = await (await open(path)).json()
  const page = url.slice('/preview'.length)
  const response = await pages.request(page)
  expect(response.headers.get('content-security-policy')).toContain('sandbox')
  expect(await response.text()).toBe('<h1>demo</h1>')
  for (const name of ['other.html', 'style.css'])
    expect((await pages.request(page.replace('demo.html', name))).status).toBe(404)
  rmSync(path)
  symlinkSync(dir + '/other.html', path)
  expect((await pages.request(page)).status).toBe(404)
})
