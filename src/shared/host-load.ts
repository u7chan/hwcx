export type CpuTimes = { busyMs: number; totalMs: number }

export type HostLoad = {
  cpuTimes: CpuTimes
  coreCount: number
  loadAverages: number[]
  memory: { totalBytes: number; availableBytes: number }
}
