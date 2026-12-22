import { cpus, freemem, loadavg, totalmem } from 'node:os'
import type { HostLoad } from '../../shared/host-load'

export function readHostLoad(): HostLoad {
  const coreTimes = cpus().map(({ times }) => times)
  const idleMs = coreTimes.reduce((sum, { idle }) => sum + idle, 0)
  const busyMs = coreTimes.reduce(
    (sum, { user, nice, sys, irq }) => sum + user + nice + sys + irq,
    0,
  )
  return {
    cpuTimes: { busyMs, totalMs: busyMs + idleMs },
    coreCount: coreTimes.length,
    loadAverages: loadavg(),
    memory: { totalBytes: totalmem(), availableBytes: freemem() },
  }
}
