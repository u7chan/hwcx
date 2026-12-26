import { chmodSync, rmSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import type { Credentials } from './isolated-cli'

const maxHeadBytes = 16 * 1024
const endOfHead = '\r\n\r\n'

export type RelayPolicy = {
  hosts: readonly string[]
  credentials: () => Credentials | undefined
  record: (host: string, allowed: boolean) => void
  createFolder?: (name: string) => boolean
  sockets?: Record<string, string>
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

function join(client: Socket, upstream: Socket, sentAlready: Buffer, onConnected?: () => void) {
  upstream.on('connect', () => {
    onConnected?.()
    if (sentAlready.length) upstream.write(sentAlready)
    client.pipe(upstream)
    upstream.pipe(client)
    client.resume()
  })
  upstream.on('error', () => client.destroy())
  upstream.on('close', () => client.destroy())
  client.on('close', () => upstream.destroy())
}

function serve(client: Socket, received: Buffer, headEnd: number, policy: RelayPolicy) {
  const head = received.subarray(0, headEnd).toString('latin1')
  const [method, target = ''] = head.split('\r\n', 1)[0]!.split(' ')
  if (method === 'GET' && target === '/credentials') {
    const credentials = policy.credentials()
    return credentials
      ? respond(client, '200 OK', JSON.stringify(credentials))
      : respond(client, '404 Not Found')
  }
  if (method === 'POST' && target === '/folder' && policy.createFolder) {
    const name = /^X-Folder: ([^\r\n]+)$/im.exec(head)?.[1]
    if (name && policy.createFolder(name)) return respond(client, '201 Created')
    return respond(client, '409 Conflict')
  }
  const served = Object.entries(policy.sockets ?? {}).find(([path]) => target.startsWith(path))
  if (served) return join(client, connect(served[1]), received)
  const allowed = policy.hosts.find((host) => method === 'CONNECT' && target === host + ':443')
  const requested = allowed ?? requestedHost(method, target)
  if (requested) policy.record(requested, !!allowed)
  if (!allowed) return respond(client, '403 Forbidden')
  join(client, connect(443, allowed), received.subarray(headEnd + endOfHead.length), () =>
    client.write('HTTP/1.1 200 Connection Established' + endOfHead),
  )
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
      serve(client, received, end, policy)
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
