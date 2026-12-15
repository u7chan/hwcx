import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../src/server/api'
import { linkedFile } from '../src/server/conversation/linked-files'
import { withMentionedFiles } from '../src/server/conversation/mentioned-files'
import { seedProject, submit } from './helpers'

let dir: string
let cwd: string
beforeEach(async () => {
  dir = mkdtempSync(tmpdir() + '/hwcx-test-')
  cwd = dir + '/sandbox'
  await seedProject(dir)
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
  for (const path of [
    'app.ts',
    '.env.json',
    'env.json',
    'escape.txt',
    '../outside.txt',
    'docs',
    '',
  ])
    expect((await app.request(url(path), { headers })).status).toBe(404)
})
