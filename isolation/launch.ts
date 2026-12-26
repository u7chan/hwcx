import { copyFile, exists, mkdir, rm, symlink } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'

const relaySocket = '/relay/relay.sock'
const proxyPort = 3128
const config = '/opt/hwcx/config'
const shared = '/opt/hwcx/shared'
const home = process.env.HOME!
const claudeHome = process.env.CLAUDE_CONFIG_DIR!

async function replace(path: string, create: () => Promise<void>) {
  await rm(path, { recursive: true, force: true })
  await create()
}

async function prepareHome() {
  await rm(claudeHome + '/sessions', { recursive: true, force: true })
  await mkdir(claudeHome + '/hwcx-context', { recursive: true })
  for (const name of ['settings.json', 'CLAUDE.md']) {
    const path = claudeHome + '/' + name
    await replace(path, () => copyFile(config + '/' + name, path))
  }
  const state = claudeHome + '/.claude.json'
  if (!(await exists(state))) await copyFile(config + '/claude.json', state)
  for (const [path, target] of [
    [claudeHome + '/skills', shared + '/.claude/skills'],
    [home + '/.agents', shared + '/.agents'],
  ] as const)
    if (await exists(target)) await replace(path, () => symlink(target, path))
}

function join(client: Socket, relay: Socket) {
  for (const [from, to] of [
    [client, relay],
    [relay, client],
  ] as const) {
    from.pipe(to)
    from.on('error', () => to.destroy())
    from.on('close', () => to.destroy())
  }
}

await prepareHome()
const bridge = createServer((client) => join(client, connect(relaySocket)))
await new Promise<void>((resolve) => bridge.listen(proxyPort, '127.0.0.1', resolve))

const credentials = await fetch('http://hwcx/credentials', { unix: relaySocket })
if (!credentials.ok) throw new Error('認証を受け取れませんでした')

const [command, ...args] = process.argv.slice(2)
const cli = Bun.spawn([command!, ...args], {
  stdio: ['inherit', 'inherit', 'inherit'],
  env: {
    ...process.env,
    ...((await credentials.json()) as Record<string, string>),
    HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`,
  },
})
for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const)
  process.on(signal, () => cli.kill(signal))
process.exit(await cli.exited)
