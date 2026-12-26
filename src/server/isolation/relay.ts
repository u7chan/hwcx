import { chmodSync, rmSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import type { Credentials } from './isolated-cli'

const maxHeadBytes = 16 * 1024
const endOfHead = '\r\n\r\n'

export type RelayPolicy = {
  hosts: readonly string[]
  credentials: () => Credentials | undefined
  record: (host: string, allowed: boolean) => void
}

function requestedHost(method: string | undefined, target: string) {
  const url = URL.parse(method === 'CONNECT' ? 'https://' + target : target)
  return url && /^https?:$/.test(url.protocol) ? url.host : undefined
}

function respond(client: Socket, status: string, body = '') {
  client.end(
    [
      `HTTP/1.1 ${status}`,
      'Content-Type: application/json',
      `Content-Length: ${Buffer.byteLength(body)}`,
      'Connection: close',
      '',
      body,
    ].join('\r\n'),
  )
}

function tunnel(client: Socket, host: string, sentAlready: Buffer) {
  const upstream = connect(443, host, () => {
    client.write('HTTP/1.1 200 Connection Established' + endOfHead)
    if (sentAlready.length) upstream.write(sentAlready)
    client.pipe(upstream)
    upstream.pipe(client)
    client.resume()
  })
  upstream.on('error', () => client.destroy())
  upstream.on('close', () => client.destroy())
  client.on('close', () => upstream.destroy())
}

function serve(client: Socket, head: string, rest: Buffer, policy: RelayPolicy) {
  const [method, target = ''] = head.split('\r\n', 1)[0]!.split(' ')
  if (method === 'GET' && target === '/credentials') {
    const credentials = policy.credentials()
    return credentials
      ? respond(client, '200 OK', JSON.stringify(credentials))
      : respond(client, '404 Not Found')
  }
  const allowed = policy.hosts.find((host) => method === 'CONNECT' && target === host + ':443')
  const requested = allowed ?? requestedHost(method, target)
  if (requested) policy.record(requested, !!allowed)
  if (!allowed) return respond(client, '403 Forbidden')
  tunnel(client, allowed, rest)
}

export function openRelay(path: string, policy: RelayPolicy) {
  const server = createServer((client) => {
    let received = Buffer.alloc(0)
    client.on('error', () => client.destroy())
    client.on('data', function readHead(chunk: Buffer) {
      received = Buffer.concat([received, chunk])
      const end = received.indexOf(endOfHead)
      if ((end < 0 ? received.length : end) > maxHeadBytes) client.destroy()
      if (end < 0 || client.destroyed) return
      client.off('data', readHead)
      client.pause()
      serve(
        client,
        received.subarray(0, end).toString('latin1'),
        received.subarray(end + endOfHead.length),
        policy,
      )
    })
  })
  rmSync(path, { force: true })
  return new Promise<Server>((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, () => {
      chmodSync(path, 0o600)
      resolve(server)
    })
  })
}
