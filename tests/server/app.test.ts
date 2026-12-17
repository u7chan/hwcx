import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createServer } from '../../src/server/app'
import { createSandbox } from '../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('health is public', async () => {
  using server = Bun.serve({ ...createServer(dir), hostname: '127.0.0.1', port: 0 })
  const response = await fetch(new URL('/health', server.url))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ status: 'ok' })
})

test('the web app manifest, icons and service worker are available before login', async () => {
  using server = Bun.serve({ ...createServer(dir), hostname: '127.0.0.1', port: 0 })
  const get = (path: string) => fetch(new URL(path, server.url))
  const manifest = await get('/manifest.webmanifest')
  expect(manifest.headers.get('content-type')).toContain('application/manifest+json')
  const { icons } = await manifest.json()
  for (const { src, sizes } of [
    ...icons,
    { src: '/static/apple-touch-icon.png', sizes: '180x180' },
  ]) {
    const response = await get(src)
    expect(response.headers.get('content-type')).toContain('image/png')
    const png = new DataView(await response.arrayBuffer())
    expect(png.getUint32(16) + 'x' + png.getUint32(20)).toBe(sizes)
  }
  const worker = await get('/sw.js')
  expect(worker.headers.get('content-type')).toContain('javascript')
})
