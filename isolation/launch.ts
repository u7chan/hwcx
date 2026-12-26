import { connect, createServer, type Socket } from 'node:net'

const relaySocket = '/relay/relay.sock'
const proxyPort = 3128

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
