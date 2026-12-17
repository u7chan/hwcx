import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { authorized, createSandbox, submit } from '../../helpers'

const originalPath = process.env.PATH
let dir: string
let bin: string
beforeEach(async () => {
  dir = await createSandbox()
  bin = mkdtempSync(tmpdir() + '/hwcx-bin-')
  for (const command of ['git', 'sh', 'cat']) await Bun.$`ln -s ${Bun.which(command)} ${bin}`
  process.env.PATH = bin
})
afterEach(() => {
  process.env.PATH = originalPath
  for (const path of [dir, bin]) rmSync(path, { recursive: true, force: true })
})

function installHcWithoutClis() {
  const script = `#!/bin/sh
case "$1" in
  ls) echo '{"terminals":[]}' ;;
  exec) shift 2; "$@" ;;
  events) cat ;;
esac
`
  writeFileSync(bin + '/hc', script, { mode: 0o755 })
}

const hcMissing = 'herdr-core が未導入です。\nサーバーに hc コマンドが見つかりません。'
const codexMissing = 'Codex が未導入です。\nサーバーに codex コマンドが見つかりません。'

test('a conversation keeps its stream open and names the missing hc', async () => {
  const response = await authorized(createApi(dir), '/conversation/events?agentId=codex')
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  try {
    expect((await reader.read()).value).toContain(': connected')
    expect((await reader.read()).value).toBe(
      'data: ' +
        JSON.stringify({
          tuiNotice: hcMissing,
          stopped: true,
          switchable: false,
          notInstalled: true,
        }) +
        '\n\n',
    )
  } finally {
    await reader.cancel()
  }
})

test('the core status says hc is not installed', async () => {
  const response = await authorized(createApi(dir), '/core')
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ error: '未導入' })
})

test('a conversation names the CLI that hc cannot find', async () => {
  installHcWithoutClis()
  const response = await authorized(createApi(dir), '/conversation/history?agentId=codex')
  expect(await response.json()).toMatchObject({ tuiNotice: codexMissing, notInstalled: true })
})

for (const [missing, prepare, error] of [
  ['hc', () => {}, hcMissing],
  ['the CLI', installHcWithoutClis, codexMissing],
] as const) {
  test(`without ${missing}, restarting explains why and closing still removes the agent`, async () => {
    prepare()
    const app = createApi(dir)
    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    const post = (action: string) =>
      app.request('/agents/codex/' + action, {
        method: 'POST',
        headers: { cookie, origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: '{}',
      })
    const restarted = await post('restart')
    expect(restarted.status).toBe(503)
    expect(await restarted.json()).toEqual({ error })
    expect((await post('close')).status).toBe(200)
    expect((await post('close')).status).toBe(404)
  })
}
