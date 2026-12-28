import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { connect, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import type { Credentials } from '../../../src/server/isolation/isolated-cli'
import { openRelay } from '../../../src/server/isolation/relay'

let dir: string
let relay: Server
let credentials: Credentials | undefined
let recorded: [string, boolean][]

beforeEach(async () => {
  dir = mkdtempSync(tmpdir() + '/hwcx-relay-')
  recorded = []
  credentials = { env: { TOKEN: 'secret' } }
  relay = await openRelay(dir + '/relay.sock', {
    hosts: ['allowed.example'],
    credentials: () => credentials,
    record: (host, allowed) => recorded.push([host, allowed]),
  })
})

afterEach(() => {
  relay.close()
  rmSync(dir, { recursive: true, force: true })
})

function exchange(request: string) {
  return new Promise<string>((resolve) => {
    let received = ''
    const client = connect(dir + '/relay.sock', () => client.write(request))
    client.on('data', (chunk) => (received += chunk))
    client.on('close', () => resolve(received))
  })
}

test('The container receives credentials only while they are available', async () => {
  const response = await exchange('GET /credentials HTTP/1.1\r\nHost: hwcx\r\n\r\n')
  expect(response).toStartWith('HTTP/1.1 200')
  expect(response).toEndWith('{"env":{"TOKEN":"secret"}}')
  credentials = undefined
  expect(await exchange('GET /credentials HTTP/1.1\r\n\r\n')).toStartWith('HTTP/1.1 404')
})

test('Connections to other hosts, ports, and plain HTTP are refused', async () => {
  for (const request of [
    'CONNECT other.example:443',
    'CONNECT allowed.example:80',
    'CONNECT allowed.example.other.example:443',
    'CONNECT notallowed.example:443',
    'CONNECT 127.0.0.1:3000',
    'GET allowed.example:443',
    'GET http://allowed.example/',
    'CONNECT user@Other.example:8443',
    'CONNECT a b',
    'POST /credentials',
  ])
    expect(await exchange(request + ' HTTP/1.1\r\n\r\n')).toStartWith('HTTP/1.1 403')
  expect(recorded).toEqual([
    ['other.example', false],
    ['allowed.example:80', false],
    ['allowed.example.other.example', false],
    ['notallowed.example', false],
    ['127.0.0.1:3000', false],
    ['allowed.example', false],
    ['other.example:8443', false],
    ['a', false],
  ])
})

test('Overlong requests are dropped without being recorded', async () => {
  const host = 'a'.repeat(17_000)
  expect(await exchange('CONNECT ' + host)).toBe('')
  expect(await exchange(`CONNECT ${host}:443 HTTP/1.1\r\n\r\n`)).toBe('')
  expect(await exchange('CONNECT ftp://x HTTP/1.1\r\n\r\n')).toStartWith('HTTP/1.1 403')
  expect(await exchange('GET ftp://files.example/ HTTP/1.1\r\n\r\n')).toStartWith('HTTP/1.1 403')
  expect(recorded).not.toContainEqual(['files.example', false])
  expect(recorded.every(([name]) => name.length < 100)).toBe(true)
})

test('Only the owner can open the relay socket', () => {
  expect(statSync(dir + '/relay.sock').mode & 0o777).toBe(0o600)
})

test('A file left at the socket path does not prevent the relay from opening', async () => {
  const path = dir + '/leftover.sock'
  writeFileSync(path, '')
  const reopened = await openRelay(path, { hosts: [], credentials: () => undefined, record() {} })
  expect(statSync(path).isSocket()).toBe(true)
  reopened.close()
})
