import { signal } from 'hono/jsx/signal'
import type { CpuTimes, HostLoad } from '../../shared/host-load'
import { api } from '../api'
import { pageVisible } from '../projects/agent-status-store'

export const hostLoad = signal<HostLoad | null>(null)
export const cpuPercent = signal<number | null>(null)
export const hostLoadShown = signal(false)

const intervalMs = 5000
const firstIntervalMs = 1000

function percentBetween(before: CpuTimes, after: CpuTimes) {
  const elapsedMs = after.totalMs - before.totalMs
  return elapsedMs > 0 ? ((after.busyMs - before.busyMs) / elapsedMs) * 100 : null
}

export function watchHostLoad() {
  if (!pageVisible.value || !hostLoadShown.value) return
  let previous: CpuTimes | null = null
  let timer: number | undefined
  let stopped = false

  async function sample() {
    const nextIntervalMs = previous ? intervalMs : firstIntervalMs
    try {
      const response = await api['host-load'].$get()
      if (!response.ok) throw new Error()
      const load = await response.json()
      if (stopped) return
      if (previous) cpuPercent.value = percentBetween(previous, load.cpuTimes)
      previous = load.cpuTimes
      hostLoad.value = load
    } catch {
      if (stopped) return
      previous = null
      cpuPercent.value = null
      hostLoad.value = null
    }
    timer = window.setTimeout(sample, nextIntervalMs)
  }

  void sample()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
