import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  accessLogDays,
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

const maxHosts = 200
const maxHostLength = 260
const saveIntervalMs = 1000
const sweepIntervalMs = 3_600_000
const keptMs = accessLogDays * 86_400_000
const retryIntervalMs = 30_000
const unsaved = new Map<string, UnsavedAccess>()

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

const listedKeys = (hosts: Iterable<HostAccess>) =>
  new Set([...hosts].filter(({ host }) => host !== otherHosts).map(keyOf))

function addAccess(hosts: Map<string, HostAccess>, added: HostAccess, listed: Set<string>) {
  const fits = listed.has(keyOf(added)) || listed.size < maxHosts
  const named = added.host !== otherHosts && added.host.length <= maxHostLength && fits
  const access = named ? added : { ...added, host: otherHosts }
  if (named) listed.add(keyOf(access))
  const known = hosts.get(keyOf(access))
  hosts.set(keyOf(access), {
    ...access,
    count: access.count + (known?.count ?? 0),
    lastAt: Math.max(access.lastAt, known?.lastAt ?? 0),
  })
}

class UnsavedAccess {
  private readonly hosts = new Map<string, HostAccess>()
  private readonly listed: Set<string>
  private pendingSave?: Timer
  private failed = false

  constructor(
    private readonly path: string,
    private readonly agent: Omit<StoredLog, 'startedAt' | 'hosts'>,
  ) {
    const saved = this.readSaved()
    this.listed = listedKeys((saved && keptPart(saved)?.hosts) ?? [])
  }

  private readSaved() {
    try {
      return readStoredLog(this.path)
    } catch (error) {
      this.reportFailure(error)
    }
  }

  private reportFailure(error: unknown) {
    if (!this.failed) console.error('isolation log', this.path, error)
    this.failed = true
  }

  private saveAfter(delayMs: number) {
    this.pendingSave ??= setTimeout(() => this.save(), delayMs)
  }

  record(host: string, allowed: boolean) {
    addAccess(this.hosts, { host, allowed, count: 1, lastAt: Date.now() }, this.listed)
    this.saveAfter(saveIntervalMs)
  }

  addedTo(stored: StoredLog | undefined): StoredLog | undefined {
    const kept = stored && keptPart(stored)
    const added = [...this.hosts.values()].filter(({ lastAt }) => isKept(lastAt))
    if (!added.length) return kept
    const log = kept ?? {
      ...this.agent,
      name: stored?.name ?? this.agent.name,
      startedAt: Math.min(...added.map(({ lastAt }) => lastAt)),
      hosts: [],
    }
    const hosts = new Map(log.hosts.map((access) => [keyOf(access), access]))
    const listed = listedKeys(log.hosts)
    for (const access of added) addAccess(hosts, access, listed)
    return { ...log, hosts: [...hosts.values()] }
  }

  save() {
    clearTimeout(this.pendingSave)
    this.pendingSave = undefined
    try {
      const log = this.addedTo(readStoredLog(this.path))
      if (log) writeLog(this.path, log)
      unsaved.delete(this.path)
    } catch (error) {
      this.reportFailure(error)
      this.saveAfter(retryIntervalMs)
    }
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

export function createAccessLog(dir: string, agent: LoggedAgent) {
  logFailure(() => {
    const path = logPath(dir, agent.id)
    if (existsSync(path)) return
    writeLog(path, { ...agentInfo(agent), startedAt: Date.now(), hosts: [] })
  })
}

export function recordAccess(dir: string, agent: LoggedAgent, host: string, allowed: boolean) {
  const path = logPath(dir, agent.id)
  const access = unsaved.get(path) ?? new UnsavedAccess(path, agentInfo(agent))
  unsaved.set(path, access)
  access.record(host, allowed)
}

export function saveAccessLogs() {
  for (const access of [...unsaved.values()]) access.save()
}

export function keepNameInLog(dir: string, id: string, name: string) {
  logFailure(() => {
    const stored = readStoredLog(logPath(dir, id))
    if (stored) writeLog(logPath(dir, id), { ...stored, name })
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
    if (!existsSync(logsDir(dir))) return
    for (const file of readdirSync(logsDir(dir)))
      logFailure(() => sweepLog(logsDir(dir) + '/' + file, now))
  })
}

export function expireAccessLogs(dir: string) {
  removeExpiredLogs(dir)
  setInterval(() => removeExpiredLogs(dir), sweepIntervalMs).unref()
}

export function readAccessLog(
  dir: string,
  id: string,
  currentNames: ReadonlyMap<string, string>,
): AccessLog | undefined {
  if (!isGeneratedAgentId(id)) return
  const path = logPath(dir, id)
  const stored = readStoredLog(path)
  const added = unsaved.get(path)
  const log = added ? added.addedTo(stored) : stored && keptPart(stored)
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
  if (!existsSync(logsDir(dir))) return []
  return readdirSync(logsDir(dir))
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
