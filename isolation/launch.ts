import { copyFile, exists, mkdir, symlink, writeFile } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import { replaceInHome } from './home-folder'

const relaySocket = '/relay/relay.sock'
const proxyPort = 3128
const config = '/opt/hwcx/config'
const shared = '/opt/hwcx/shared'
const home = process.env.HOME!
const sharedFolders = ['.agents', '.claude/skills', '.gemini/config/skills']

async function configFiles(folder: string) {
  const root = config + '/' + folder
  if (!(await exists(root))) return []
  const paths = new Bun.Glob('**/*').scan({ cwd: root, dot: true })
  return (await Array.fromAsync(paths)).map((path) => ({ path, source: root + '/' + path }))
}

async function prepareHome() {
  await replaceInHome(home, '.claude/sessions', mkdir)
  await replaceInHome(home, '.claude/hwcx-context/.keep', (target) => writeFile(target, ''))
  for (const { path, source } of await configFiles('replaced'))
    await replaceInHome(home, path, (target) => copyFile(source, target))
  for (const { path, source } of await configFiles('initial'))
    if (!(await exists(home + '/' + path)))
      await replaceInHome(home, path, (target) => copyFile(source, target))
  for (const path of sharedFolders)
    if (await exists(shared + '/' + path))
      await replaceInHome(home, path, (target) => symlink(shared + '/' + path, target))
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
  await replaceInHome(home, path, (target) => writeFile(target, content, { mode: 0o600 }))

const [command, ...args] = process.argv.slice(2)
const cli = Bun.spawn([command!, ...args], {
  stdio: ['inherit', 'inherit', 'inherit'],
  env: {
    ...process.env,
    ...credentials.env,
    HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`,
    NO_PROXY: '127.0.0.1',
  },
})
for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const)
  process.on(signal, () => cli.kill(signal))
process.exit(await cli.exited)
