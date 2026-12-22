import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import type { HostLoad } from '../../../src/shared/host-load'
import { authorized, createSandbox } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

test('the host load counts reclaimable cache as available memory', async () => {
  const response = await authorized(createApi(dir), '/host-load')
  const { cpuTimes, coreCount, loadAverages, memory } = (await response.json()) as HostLoad
  expect(coreCount).toBeGreaterThan(0)
  expect(loadAverages).toHaveLength(3)
  expect(cpuTimes.busyMs).toBeGreaterThan(0)
  expect(cpuTimes.totalMs).toBeGreaterThan(cpuTimes.busyMs)

  const meminfo = await Bun.file('/proc/meminfo').text()
  const availableKb = Number(meminfo.match(/^MemAvailable:\s+(\d+)/m)![1])
  const differenceBytes = Math.abs(memory.availableBytes - availableKb * 1024)
  expect(differenceBytes).toBeLessThan(memory.totalBytes * 0.02)
})
