import { randomBytes } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'
import {
  accessLogDays,
  maxToolCalls,
  type ToolCall,
  type ToolInput,
  type ToolOutput,
} from '../../shared/access-log'
import type { Agent } from '../../shared/project'
import { isGeneratedAgentId } from '../projects/agent-id'

type LoggedAgent = Pick<Agent, 'id' | 'name' | 'provider' | 'model' | 'isolation'>
type AgentInfo = Pick<Agent, 'name' | 'provider' | 'model'> & { folder: string }
type StartedCall = Pick<
  ToolCall,
  'id' | 'server' | 'tool' | 'startedAt' | 'input' | 'omittedInput'
> & { refusedBecause?: string }
type CallResult = Required<Pick<ToolCall, 'id' | 'endedAt'>> &
  Pick<ToolCall, 'state' | 'output' | 'reason'>
type Line = { agent?: AgentInfo; name?: string; call?: StartedCall; result?: CallResult }

export type NewCall = {
  server: string
  tool: string
  input: Record<string, unknown>
  refusedBecause?: string
}

const maxInputLength = 8000
const maxNameLength = 200
const unrecordedReason = '結果を記録できませんでした。ツールは実行された可能性があります'
const keptMs = accessLogDays * 86_400_000
const runningCalls = new Set<string>()
const recordedCounts = new Map<string, number>()

const logsDir = (dir: string) => dir + '/tool-log'
const logPath = (dir: string, id: string) => `${logsDir(dir)}/${id}.jsonl`

function isKept(timeMs: number, now = Date.now()) {
  return now - timeMs <= keptMs
}

function parseLine(text: string): Line[] {
  try {
    return text ? [JSON.parse(text)] : []
  } catch {
    return []
  }
}

function unlessMissing<T>(read: () => T, fallback: T) {
  try {
    return read()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return fallback
  }
}

function readLines(path: string) {
  return unlessMissing(() => readFileSync(path, 'utf8'), '')
    .split('\n')
    .flatMap(parseLine)
}

function readLogsDir(dir: string) {
  return unlessMissing(() => readdirSync(logsDir(dir)), [])
}

function writeLines(lines: Line[]) {
  return lines.map((line) => '\n' + JSON.stringify(line)).join('')
}

function appendLines(path: string, lines: Line[]) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  appendFileSync(path, writeLines(lines), { mode: 0o600 })
}

function startedCalls(lines: Line[], now?: number) {
  return lines.flatMap(({ call }) => (call && isKept(call.startedAt, now) ? call : []))
}

function recordedInput(input: Record<string, unknown>) {
  let left = maxInputLength
  let omittedInput = 0
  function cut(text: string) {
    const kept = text.slice(0, left)
    left -= kept.length
    omittedInput += text.length - kept.length
    return kept
  }
  const recorded = Object.entries(input).flatMap(([name, value]): ToolInput[] => {
    const field = {
      name: cut(name),
      value: cut(typeof value === 'string' ? value : JSON.stringify(value)),
    }
    return field.name || field.value ? [field] : []
  })
  return { input: recorded, ...(omittedInput ? { omittedInput } : {}) }
}

export function recordCall(
  dir: string,
  { id: agentId, name, provider, model, isolation }: LoggedAgent,
  { server, tool, input, refusedBecause }: NewCall,
) {
  const path = logPath(dir, agentId)
  const recorded = recordedCounts.get(path) ?? startedCalls(readLines(path)).length
  if (recorded >= maxToolCalls) {
    recordedCounts.set(path, recorded)
    return
  }
  const id = randomBytes(8).toString('hex')
  const hasAgent = recorded > 0 && existsSync(path)
  appendLines(path, [
    ...(hasAgent ? [] : [{ agent: { name, provider, model, folder: isolation!.folder } }]),
    {
      call: {
        id,
        server: server.slice(0, maxNameLength),
        tool: tool.slice(0, maxNameLength),
        startedAt: Date.now(),
        ...recordedInput(input),
        refusedBecause,
      },
    },
  ])
  recordedCounts.set(path, recorded + 1)
  if (!refusedBecause) runningCalls.add(id)
  return id
}

export function recordResult(
  dir: string,
  agentId: string,
  callId: string,
  result: { state: ToolCall['state']; output: ToolOutput[]; reason?: string },
) {
  runningCalls.delete(callId)
  appendLines(logPath(dir, agentId), [{ result: { ...result, id: callId, endedAt: Date.now() } }])
}

export function forgetRecordedCount(dir: string, agentId: string) {
  recordedCounts.delete(logPath(dir, agentId))
}

export function keepNameInToolLog(dir: string, agentId: string, name: string, folder?: string) {
  const path = logPath(dir, agentId)
  logFailure(agentId, () => {
    const agent = readLines(path).findLast((line) => line.agent)?.agent
    if (agent) appendLines(path, [folder ? { agent: { ...agent, name, folder }, name } : { name }])
  })
}

function withResult(
  { refusedBecause, ...call }: StartedCall,
  result: CallResult | undefined,
): ToolCall {
  if (refusedBecause) return { ...call, state: 'refused', output: [], reason: refusedBecause }
  if (result) return { ...call, ...result }
  if (runningCalls.has(call.id)) return { ...call, state: 'running', output: [] }
  return { ...call, state: 'unknown', output: [], reason: unrecordedReason }
}

export function readToolLog(dir: string, agentId: string) {
  if (!isGeneratedAgentId(agentId)) return
  const lines = readLines(logPath(dir, agentId))
  const results = new Map(lines.flatMap(({ result }) => (result ? [[result.id, result]] : [])))
  const calls = startedCalls(lines).map((call) => withResult(call, results.get(call.id)))
  const agent = lines.findLast((line) => line.agent)?.agent
  if (!agent || !calls.length) return
  const name = lines.findLast((line) => line.name)?.name ?? agent.name
  return { ...agent, name, calls: calls.toReversed() }
}

export function loggedToolUsers(dir: string) {
  return readLogsDir(dir).flatMap((file) =>
    file.endsWith('.jsonl') ? file.slice(0, -'.jsonl'.length) : [],
  )
}

function sweepToolLog(path: string, now: number) {
  const lines = readLines(path)
  const started = lines.filter(({ call }) => call).length
  const kept = new Set(startedCalls(lines, now).map(({ id }) => id))
  if (kept.size && kept.size === started) return
  if (!started && isKept(statSync(path).mtimeMs, now)) return
  recordedCounts.delete(path)
  if (!kept.size) return rmSync(path, { force: true })
  const remaining = lines.filter(({ call, result }) => {
    const callId = (call ?? result)?.id
    return callId === undefined || kept.has(callId)
  })
  writeFileSync(path + '.tmp', writeLines(remaining), { mode: 0o600 })
  renameSync(path + '.tmp', path)
}

function logFailure(name: string, action: () => void) {
  try {
    action()
  } catch (error) {
    console.error('tool log', name, error)
  }
}

export function removeExpiredCalls(dir: string, now = Date.now()) {
  logFailure('folder', () => {
    for (const file of readLogsDir(dir))
      if (file.endsWith('.tmp'))
        logFailure(file, () => rmSync(logsDir(dir) + '/' + file, { force: true }))
    for (const agentId of loggedToolUsers(dir))
      logFailure(agentId, () => sweepToolLog(logPath(dir, agentId), now))
  })
}
