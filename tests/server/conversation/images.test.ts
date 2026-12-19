import { rmSync, symlinkSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { generatedImageFile } from '../../../src/server/conversation/generated-images'
import { withMentionedFiles } from '../../../src/server/conversation/mentioned-files'
import { createSandbox, submit } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('all CLI histories expose authenticated image URLs above user text', async () => {
  const batch = crypto.randomUUID()
  const path = `${dir}/attachments/${batch}/image-1.gif`
  const bytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
  await Bun.write(path, bytes)
  const pdf = `${dir}/attachments/${batch}/2-report.pdf`
  await Bun.write(pdf, '%PDF-1.7')
  const block = `<attached_files>\n- ${path}\n- ${pdf}\n</attached_files>`
  const text = '説明して\n\n' + block
  const url = `/conversation/images/${batch}/image-1.gif`
  const app = createApi(dir, {
    getHistory: async ({ cli }) => ({
      messages: [
        {
          role: 'user',
          text:
            cli === 'claude'
              ? `\n<pasted_content id="5f09">\n${text}\n</pasted_content id="5f09">\n`
              : text,
          timestampMs: null,
        },
        { role: 'user', text: block, timestampMs: null },
        { role: 'assistant', text: block, timestampMs: null },
        {
          role: 'user',
          text: '\n\n<pasted_content id="ad33">\n長い文章\n</pasted_content id="ad33">\n',
          timestampMs: null,
        },
      ],
      modelInfo: null,
      threadPrefix: crypto.randomUUID(),
      working: false,
      blocked: false,
    }),
  })
  const generatedUrl = `/conversation/generated-images/codex/${batch}/exec-1.png`
  expect((await app.request(url)).status).toBe(401)
  expect((await app.request(generatedUrl)).status).toBe(401)
  const register = await submit(app, 'register')
  const headers = { cookie: register.headers.get('set-cookie')!.split(';')[0]! }
  expect((await app.request(generatedUrl, { headers })).status).toBe(404)
  for (const cli of ['codex', 'claude', 'agy']) {
    const res = await app.request('/conversation/history?agentId=' + cli, { headers })
    expect(await res.json()).toMatchObject({
      messages: [
        { text: '説明して', images: ['/api' + url], files: ['report.pdf'] },
        { text: '', images: ['/api' + url], files: ['report.pdf'] },
        { text: block },
        { text: '長い文章' },
      ],
    })
  }
  const file = await app.request(url, { headers })
  expect(file.headers.get('content-type')).toContain('image/gif')
  expect(await file.bytes()).toEqual(new Uint8Array(bytes))
  expect((await app.request(url.replace('image-1.gif', 'auth.json'), { headers })).status).toBe(404)
  expect((await app.request(url.replace('image-1.gif', '2-report.pdf'), { headers })).status).toBe(
    404,
  )
})

test('Claude replies preview temporary images immediately after a full-width colon', async () => {
  const path = dir + '/light.png'
  await Bun.write(path, 'image')
  const message = await withMentionedFiles(
    { id: 'claude', cli: 'claude', cwd: dir + '/sandbox', name: '' },
    { role: 'assistant', text: `- ライト：${path}`, timestampMs: null },
  )
  expect(message.images).toHaveLength(1)
  expect(message.images![0]).toContain(encodeURIComponent(path))
})

test('replies show only the images they mention and fall back to every generated image', async () => {
  const bytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
  const cwd = dir + '/sandbox'
  await Bun.write(cwd + '/art/犬.gif', bytes)
  await Bun.write(dir + '/outside.gif', bytes)
  await Bun.write(cwd + '/secret.txt', 'secret')
  symlinkSync(dir + '/outside.gif', cwd + '/escape.gif')
  symlinkSync(cwd + '/secret.txt', cwd + '/secret.gif')
  const generated = ['/api/conversation/generated-images/codex/x/a.png', '/b.png']
  const reply = (text: string, images?: string[]) => ({
    role: 'assistant' as const,
    text,
    ...(images ? { images } : {}),
    timestampMs: null,
  })
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: [
        reply(`保存しました。\n\n\`${cwd}/art/犬.gif\``, generated),
        reply('[犬](art/犬.gif) を保存しました', generated),
        reply(`[犬.gif](file://${cwd}/art/${encodeURIComponent('犬')}.gif)`),
        reply('作りました', generated),
        reply(`${cwd}/missing.gif ../outside.gif escape.gif secret.gif`, generated),
        reply('art/犬.gif を参照しています'),
      ],
      modelInfo: null,
      threadPrefix: crypto.randomUUID(),
      working: false,
      blocked: false,
    }),
  })
  const imagePath = '/conversation/workspace-images?agentId=codex&path='
  expect((await app.request(imagePath + 'art/犬.gif')).status).toBe(401)
  const register = await submit(app, 'register')
  const headers = { cookie: register.headers.get('set-cookie')!.split(';')[0]! }
  const images = async (cli: string) => {
    const res = await app.request('/conversation/history?agentId=' + cli, { headers })
    const { messages } = (await res.json()) as { messages: { images?: string[] }[] }
    return messages.map((message) => message.images)
  }
  for (const cli of ['codex', 'agy']) {
    const [first, ...rest] = await images(cli)
    expect(first).toHaveLength(1)
    expect(rest).toEqual([first, first, generated, generated, undefined])
    const file = await app.request(first![0]!.replace('/api', ''), { headers })
    expect(file.headers.get('content-type')).toContain('image/gif')
    expect(await file.bytes()).toEqual(new Uint8Array(bytes))
  }
  expect((await images('claude'))[2]).toBeUndefined()
  for (const path of [
    '../outside.gif',
    dir + '/outside.gif',
    'escape.gif',
    'secret.gif',
    'art',
    '',
  ])
    expect((await app.request(imagePath + encodeURIComponent(path), { headers })).status).toBe(404)
})

test('only image names inside a thread folder resolve to a generated image', () => {
  const threadId = crypto.randomUUID()
  expect(generatedImageFile('codex', threadId, 'exec-1.png')?.name).toEndWith(
    `/generated_images/${threadId}/exec-1.png`,
  )
  expect(generatedImageFile('agy', threadId, 'cat_1.jpg')?.name).toEndWith(
    `/brain/${threadId}/cat_1.jpg`,
  )
  for (const name of ['../auth.png', '..', 'auth.json', '.png', 'a/b.png'])
    expect(generatedImageFile('agy', threadId, name)).toBeNull()
  expect(generatedImageFile('codex', '..', 'exec-1.png')).toBeNull()
  expect(generatedImageFile('claude', threadId, 'exec-1.png')).toBeNull()
})

test('Markdown images retain the exact reference and only resolve allowed files', async () => {
  const cwd = dir + '/sandbox'
  const path = dir + '/before.png'
  await Bun.write(path, 'before')
  await Bun.write(cwd + '/犬.png', 'after')
  const encoded = `file://${cwd}/%E7%8A%AC.png`
  const extra = '/api/conversation/generated-images/codex/x/other.png'
  const agent = { id: 'codex', cli: 'codex' as const, cwd, name: '' }
  const reply = {
    role: 'assistant' as const,
    text: `![前](${path}) ![後](犬.png) ![](${encoded}) ![なし](missing.png) ![外](https://example.org/a.png)`,
    timestampMs: null,
  }
  const message = await withMentionedFiles(agent, reply)
  expect(message.images).toHaveLength(2)
  expect(message.images![0]).toContain(encodeURIComponent(path))
  expect(message.images![1]).toContain(encodeURIComponent('犬.png'))
  expect(message.inlineImages).toEqual({
    [path]: message.images![0],
    '犬.png': message.images![1],
    [encoded]: message.images![1],
  })
  const mixed = await withMentionedFiles(agent, { ...reply, images: [extra] })
  expect(mixed.images).toEqual([...message.images!, extra])
})
