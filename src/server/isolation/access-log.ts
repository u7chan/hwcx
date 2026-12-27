import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import {
  accessLogDays,
  isAgyTelemetryHost,
  otherHosts,
  type AccessLog,
  type AccessLogSummary,
  type HostAccess,
} from '../../shared/access-log'
import { isProvider, type Agent } from '../../shared/project'
import { isGeneratedAgentId } from '../projects/agent-id'
import { readSettings, writeSettings } from '../settings'

type StoredLog = Omit<AccessLog, 'agentId' | 'ended' | 'hostCount'>
type LoggedAgent = Pick<Agent, 'id' | 'name' | 'provider' | 'model' | 'isolation'>

const maxRefusedHosts = 200
const maxHostLength = 260
const saveIntervalMs = 1000
const telemetrySaveIntervalMs = 60_000
const keptMs = accessLogDays * 86_400_000
const retryIntervalMs = 30_000
const recorders = new Map<string, AccessRecorder>()

const logsDir = (dir: string) => dir + '/isolation-log'
const logPath = (dir: string, id: string) => `${logsDir(dir)}/${id}.json`

function isHostAccess(value: unknown): value is HostAccess {
  const { host, allowed, count, lastAt } = (value ?? {}) as Partial<HostAccess>
  return (
    typeof host === 'string' &&
    typeof allowed === 'boolean' &&
    Number.isFinite(count) &&
    Number.isFinite(lastAt)
  )
}

function readStoredLog(path: string): StoredLog | undefined {
  if (!existsSync(path)) return
  const log = readSettings<StoredLog | null>(path, null)
  const valid =
    typeof log?.name === 'string' &&
    isProvider(log.provider) &&
    typeof log.folder === 'string' &&
    Number.isFinite(log.startedAt) &&
    Array.isArray(log.hosts) &&
    log.hosts.every(isHostAccess)
  if (!valid) throw new Error('Unexpected access log: ' + path)
  return log
}

function writeLog(path: string, log: StoredLog) {
  const folder = dirname(path)
  if (!existsSync(folder)) mkdirSync(folder, { mode: 0o700 })
  writeSettings(path, log)
}

function isKept(timeMs: number, now = Date.now()) {
  return now - timeMs <= keptMs
}

function keptPart(log: StoredLog, now?: number): StoredLog | undefined {
  const hosts = log.hosts.filter(({ lastAt }) => isKept(lastAt, now))
  if (hosts.length || isKept(log.startedAt, now)) return { ...log, hosts }
}

const keyOf = ({ host, allowed }: Pick<HostAccess, 'host' | 'allowed'>) => allowed + ' ' + host

type RefusedTimes = Map<string, number>

const refusedTimes = (hosts: HostAccess[]): RefusedTimes =>
  new Map(
    hosts.flatMap(({ host, allowed, lastAt }) =>
      allowed || host === otherHosts ? [] : [[host, lastAt]],
    ),
  )

function isNamed({ host, allowed }: HostAccess, refused: RefusedTimes) {
  if (allowed || refused.has(host)) return true
  return host.length <= maxHostLength && refused.size < maxRefusedHosts
}

function addAccess(hosts: Map<string, HostAccess>, added: HostAccess, refused: RefusedTimes) {
  const access = isNamed(added, refused) ? added : { ...added, host: otherHosts }
  if (!access.allowed && access.host !== otherHosts) refused.set(access.host, access.lastAt)
  const known = hosts.get(keyOf(access))
  hosts.set(keyOf(access), {
    ...access,
    count: access.count + (known?.count ?? 0),
    lastAt: Math.max(access.lastAt, known?.lastAt ?? 0),
  })
}

class AccessRecorder {
  private readonly unsaved = new Map<string, HostAccess>()
  private refused: RefusedTimes = new Map()
  private inUse = false
  private pendingSave?: { timer: Timer; delayMs: number }
  private failed = false

  constructor(
    private readonly path: string,
    private readonly agent: Omit<StoredLog, 'startedAt' | 'hosts'>,
  ) {}

  setFolder(folder: string) {
    this.agent.folder = folder
  }

  setInUse(inUse: boolean) {
    this.inUse = inUse
    this.release()
  }

  private release() {
    if (!this.inUse && !this.unsaved.size) recorders.delete(this.path)
  }

  private readRefusedTimes() {
    try {
      const saved = readStoredLog(this.path)
      this.refused = refusedTimes((saved && keptPart(saved)?.hosts) ?? [])
    } catch (error) {
      this.reportFailure(error)
    }
  }

  private reportFailure(error: unknown) {
    if (!this.failed) console.error('isolation log', this.path, error)
    this.failed = true
  }

  private saveAfter(delayMs: number) {
    if (
      this.pendingSave &&
      (this.pendingSave.delayMs !== telemetrySaveIntervalMs || delayMs === telemetrySaveIntervalMs)
    )
      return
    clearTimeout(this.pendingSave?.timer)
    this.pendingSave = { timer: setTimeout(() => this.save(), delayMs), delayMs }
  }

  record(host: string, allowed: boolean) {
    if (!this.unsaved.size) this.readRefusedTimes()
    const repeatedTelemetry =
      !allowed && this.refused.has(host) && isAgyTelemetryHost(this.agent.provider, host)
    addAccess(this.unsaved, { host, allowed, count: 1, lastAt: Date.now() }, this.refused)
    this.saveAfter(repeatedTelemetry ? telemetrySaveIntervalMs : saveIntervalMs)
  }

  addedTo(stored: StoredLog | undefined): StoredLog | undefined {
    const kept = stored && keptPart(stored)
    const added = [...this.unsaved.values()].filter(({ lastAt }) => isKept(lastAt))
    if (!added.length) return kept
    const log = kept ?? {
      ...this.agent,
      name: stored?.name ?? this.agent.name,
      startedAt: Math.min(...added.map(({ lastAt }) => lastAt)),
      hosts: [],
    }
    const hosts = new Map(log.hosts.map((access) => [keyOf(access), access]))
    const refused = refusedTimes(log.hosts)
    for (const access of added) addAccess(hosts, access, refused)
    return { ...log, hosts: [...hosts.values()] }
  }

  save() {
    clearTimeout(this.pendingSave?.timer)
    this.pendingSave = undefined
    if (!this.unsaved.size) return
    try {
      const log = this.addedTo(readStoredLog(this.path))
      if (log) writeLog(this.path, log)
      this.unsaved.clear()
      this.failed = false
      this.release()
    } catch (error) {
      this.reportFailure(error)
      this.saveAfter(retryIntervalMs)
    }
  }

  forgetExpired() {
    for (const [key, { lastAt }] of this.unsaved) if (!isKept(lastAt)) this.unsaved.delete(key)
    for (const [host, lastAt] of this.refused) if (!isKept(lastAt)) this.refused.delete(host)
    if (!this.unsaved.size) this.readRefusedTimes()
    this.release()
  }
}

function logFailure(action: () => void) {
  try {
    action()
  } catch (error) {
    console.error('isolation log', error)
  }
}

function agentInfo({ name, provider, model, isolation }: LoggedAgent) {
  return { name, provider, model, folder: isolation!.folder }
}

function recorderOf(dir: string, agent: LoggedAgent) {
  const path = logPath(dir, agent.id)
  const recorder = recorders.get(path) ?? new AccessRecorder(path, agentInfo(agent))
  recorders.set(path, recorder)
  return recorder
}

export function openAccessLog(dir: string, agent: LoggedAgent) {
  recorderOf(dir, agent).setInUse(true)
}

export function recordAccess(dir: string, agent: LoggedAgent, host: string, allowed: boolean) {
  recorderOf(dir, agent).record(host, allowed)
}

export function closeAccessLog(dir: string, id: string) {
  const recorder = recorders.get(logPath(dir, id))
  recorder?.save()
  recorder?.setInUse(false)
}

export function saveAccessLogs() {
  for (const recorder of [...recorders.values()]) recorder.save()
}

export function keepNameInLog(dir: string, id: string, name: string, folder?: string) {
  const path = logPath(dir, id)
  if (folder) recorders.get(path)?.setFolder(folder)
  recorders.get(path)?.save()
  logFailure(() => {
    const stored = readStoredLog(path)
    if (stored) writeLog(path, { ...stored, name, folder: folder ?? stored.folder })
  })
}

function sweepLog(path: string, now: number) {
  let kept: StoredLog | undefined
  let stored: StoredLog | undefined
  try {
    stored = readStoredLog(path)
    kept = stored && keptPart(stored, now)
  } catch {
    if (isKept(statSync(path).mtimeMs, now)) return
  }
  if (!kept) rmSync(path, { force: true })
  else if (kept.hosts.length < stored!.hosts.length) writeLog(path, kept)
}

export function removeExpiredLogs(dir: string, now = Date.now()) {
  logFailure(() => {
    for (const recorder of [...recorders.values()]) recorder.forgetExpired()
    if (!existsSync(logsDir(dir))) return
    for (const file of readdirSync(logsDir(dir)))
      logFailure(() => sweepLog(logsDir(dir) + '/' + file, now))
  })
}

export function readAccessLog(
  dir: string,
  id: string,
  currentNames: ReadonlyMap<string, string>,
): AccessLog | undefined {
  if (!isGeneratedAgentId(id)) return
  const path = logPath(dir, id)
  const stored = readStoredLog(path)
  const recorder = recorders.get(path)
  const log = recorder ? recorder.addedTo(stored) : stored && keptPart(stored)
  if (!log) return
  return {
    ...log,
    agentId: id,
    name: currentNames.get(id) ?? log.name,
    ended: !currentNames.has(id),
    hostCount: log.hosts.length,
    hosts: log.hosts.sort((a, b) => b.lastAt - a.lastAt),
  }
}

export function listAccessLogs(
  dir: string,
  currentNames: ReadonlyMap<string, string>,
): AccessLogSummary[] {
  const files = existsSync(logsDir(dir)) ? readdirSync(logsDir(dir)) : []
  const unsavedFiles = [...recorders.keys()].flatMap((path) =>
    dirname(path) === logsDir(dir) ? basename(path) : [],
  )
  return [...new Set([...files, ...unsavedFiles])]
    .flatMap((file) => {
      try {
        const log = readAccessLog(dir, file.replace(/\.json$/, ''), currentNames)
        if (!log) return []
        const { hosts: _hosts, ...summary } = log
        return summary
      } catch (error) {
        console.error('isolation log', file, error)
        return []
      }
    })
    .sort((a, b) => b.startedAt - a.startedAt)
}
