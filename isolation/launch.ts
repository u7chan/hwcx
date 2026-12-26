import { copyFile, exists, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import { dirname } from 'node:path'

const relaySocket = '/relay/relay.sock'
const proxyPort = 3128
const config = '/opt/hwcx/config'
const shared = '/opt/hwcx/shared'
const home = process.env.HOME!
const sharedFolders = ['.agents', '.claude/skills', '.gemini/config/skills']

async function replace(path: string, create: (target: string) => Promise<void>) {
  const target = home + '/' + path
  await rm(target, { recursive: true, force: true })
  await mkdir(dirname(target), { recursive: true })
  await create(target)
}

async function configFiles(folder: string) {
  const root = config + '/' + folder
  if (!(await exists(root))) return []
  const paths = new Bun.Glob('**/*').scan({ cwd: root, dot: true })
  return (await Array.fromAsync(paths)).map((path) => ({ path, source: root + '/' + path }))
}

async function prepareHome() {
  await rm(home + '/.claude/sessions', { recursive: true, force: true })
  for (const { path, source } of await configFiles('replaced'))
    await replace(path, (target) => copyFile(source, target))
  for (const { path, source } of await configFiles('initial'))
    if (!(await exists(home + '/' + path)))
      await replace(path, (target) => copyFile(source, target))
  for (const path of sharedFolders)
    if (await exists(shared + '/' + path))
      await replace(path, (target) => symlink(shared + '/' + path, target))
  await mkdir(home + '/.claude/hwcx-context', { recursive: true })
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

const response = await fetch('http://hwcx/credentials', { unix: relaySocket })
if (!response.ok) throw new Error('認証を受け取れませんでした')
const credentials = (await response.json()) as {
  env?: Record<string, string>
  files?: Record<string, string>
}
for (const [path, content] of Object.entries(credentials.files ?? {}))
  await replace(path, (target) => writeFile(target, content, { mode: 0o600 }))

const [command, ...args] = process.argv.slice(2)
const cli = Bun.spawn([command!, ...args], {
  stdio: ['inherit', 'inherit', 'inherit'],
  env: {
    ...process.env,
    ...credentials.env,
    HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`,
  },
})
for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const)
  process.on(signal, () => cli.kill(signal))
process.exit(await cli.exited)
