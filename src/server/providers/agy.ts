import { Database } from 'bun:sqlite'
import { appendFile, readdir, readlink } from 'node:fs/promises'
import type { Capabilities } from '../../shared/capabilities'
import type { Message } from '../conversation/history'
import { contextUsage, type ContextUsage } from '../conversation/context'
import { generatedImageUrl } from '../conversation/generated-images'
import { uuidPattern as uuid } from '../uuid'
import { maxThreads, replyExcerpt, threadTitle, type ThreadSummary } from '../conversation/threads'
import { configuredServerNames, groupByOrigin, skillFileOrigin } from './capability-sources'
import { agyConfigDir, agyHome } from './cli-homes'
import { completeRecords } from './records'
import { mcpCallMessage } from './mcp-call'

function titleOptions(command: string, cwd?: string) {
  return [
    '--settings',
    JSON.stringify({
      title: { type: 'command', command },
      trustedWorkspaces: cwd ? [cwd] : undefined,
    }),
  ]
}

export const legacyAgyTitleOptions = titleOptions(
  `bun -e 'const {conversation_id:id,context_window:c}=await Bun.stdin.json(); console.log("agy",id,c.total_input_tokens,c.context_window_size,c.used_percentage)'`,
)

export function agyTitleOptions(cwd?: string) {
  return titleOptions(
    `bun -e 'const {conversation_id:id,context_window:c,model:m}=await Bun.stdin.json(); console.log("agy",id,c.total_input_tokens,c.context_window_size,c.used_percentage,JSON.stringify([m?.display_name||m?.id,m?.effort]))'`,
    cwd,
  )
}

export function agyModel(title: string, id: string) {
  const match = /^agy ([a-f0-9-]*) \S+ \S+ \S+ (\[.*\])$/.exec(title)
  if (!match || (match[1] && match[1] !== id)) return
  try {
    const [label, level] = JSON.parse(match[2])
    if (typeof label !== 'string' || !/^[\w][\w .()+/-]{0,79}$/.test(label)) return
    const effort =
      typeof level === 'string' && /^(none|low|medium|high|xhigh|max)$/.test(level)
        ? level
        : undefined
    const displayName =
      effort && label.toLowerCase().endsWith(' (' + effort + ')')
        ? label.slice(0, -effort.length - 3)
        : label
    return { model: displayName.toLowerCase().replace(/ +/g, '-'), displayName, effort }
  } catch {
    return
  }
}

export function agyContext(title: string, id: string) {
  const match = /^agy ([a-f0-9-]+) (\d+) (\d+) (\d+(?:\.\d+)?)(?: .*)?$/.exec(title)
  if (!match || match[1] !== id) return null
  const usage = contextUsage(Number(match[2]), Number(match[3]))
  const compactPercent = Number(match[4])
  if (!usage || !Number.isFinite(compactPercent) || compactPercent > 100) return null
  return { ...usage, compactPercent }
}

async function openPresenceLockIds(pid: number) {
  const dir = '/proc/' + pid + '/fd'
  const prefix = agyHome + '/presence/'
  const ids = new Set<string>()
  for (const fd of await readdir(dir)) {
    const path = await readlink(dir + '/' + fd).catch(() => '')
    if (!path.startsWith(prefix) || !path.endsWith('.lock')) continue
    const id = path.slice(prefix.length, -5)
    if (uuid.test(id)) ids.add(id)
  }
  return ids
}

export async function agySession(pid: number, cwd: string) {
  const ids = await openPresenceLockIds(pid)
  if (ids.size !== 1) return
  const [id] = ids
  if (!(await transcript(id).exists())) return id
  if ((await workspaceThreads(cwd)).some((thread) => thread.id === id)) return id
}

export function parseAgyThreads(content: string, cwd: string) {
  const threads = new Map<string, { id: string; title: string; updatedAt: number }>()
  for (const row of completeRecords(content)) {
    const id = row?.conversationId
    if (
      row?.workspace !== cwd ||
      !uuid.test(id) ||
      row.type === 'slash_command' ||
      typeof row.display !== 'string' ||
      !row.display.trim() ||
      !Number.isFinite(row.timestamp)
    )
      continue
    const title = threads.get(id)?.title ?? threadTitle(row.display.trim())
    threads.set(id, { id, title, updatedAt: row.timestamp / 1000 })
  }
  return [...threads.values()].sort((a, b) => b.updatedAt - a.updatedAt)
}

async function workspaceThreads(cwd: string) {
  const history = Bun.file(agyHome + '/history.jsonl')
  return (await history.exists()) ? parseAgyThreads(await history.text(), cwd) : []
}

export async function listAgyThreads(cwd: string) {
  const threads: ThreadSummary[] = []
  for (const thread of await workspaceThreads(cwd)) {
    const file = transcript(thread.id)
    if (await file.exists()) threads.push({ ...thread, ...agyThreadStats(await file.text()) })
    if (threads.length === maxThreads) break
  }
  return threads
}

export function agyThreadStats(content: string) {
  const { messages, contextTokens } = parseAgyHistory(content)
  const turns = messages.filter((message) => message.role === 'user').length
  const lastReply = replyExcerpt(
    messages.findLast((message) => message.role === 'assistant' && message.text)?.text,
  )
  return { turns, contextTokens, lastReply }
}

function agyCommandOutput(content: string) {
  const text = content.replaceAll('\r\n', '\n')
  const marker = '\nCommand output:\n'
  const start = text.indexOf(marker)
  if (start >= 0) return text.slice(start + marker.length)
  return text.replace(/^Created At: .*\n(?:Completed At: .*\n)?/, '')
}

function agyCommandDurationMs(content: string) {
  const times = /^Created At: (.+)\r?\nCompleted At: (.+)$/m.exec(content)
  if (!times) return
  const durationMs = Date.parse(times[2]!) - Date.parse(times[1]!)
  return Number.isFinite(durationMs) ? durationMs : undefined
}

function decodeToolArgument(value: string) {
  try {
    const decoded = JSON.parse(value)
    return typeof decoded === 'string' ? decoded : value
  } catch {
    return value
  }
}

type ToolCall = {
  name?: string
  args?: {
    CommandLine?: string
    toolSummary?: string
    ServerName?: string
    ToolName?: string
    Arguments?: string
  }
}

function readToolCall({ name, args }: ToolCall, timestampMs: number | null): Message | undefined {
  if (
    name === 'call_mcp_tool' &&
    typeof args?.ServerName === 'string' &&
    typeof args.ToolName === 'string'
  )
    return mcpCallMessage(
      decodeToolArgument(args.ServerName).replace(/^hwcx_/, ''),
      decodeToolArgument(args.ToolName),
      args.Arguments,
      timestampMs,
    )
  if (name !== 'run_command' || typeof args?.CommandLine !== 'string') return
  const description = typeof args.toolSummary === 'string' && decodeToolArgument(args.toolSummary)
  return {
    role: 'command',
    text: decodeToolArgument(args.CommandLine),
    ranBy: 'agent',
    ...(description ? { description } : {}),
    timestampMs,
  }
}

const conversationImagePattern = /\/brain\/([0-9a-f-]{36})\/([\w-]+\.(?:png|jpe?g|webp|gif))/g

function conversationImages(content: unknown, id: string) {
  if (typeof content !== 'string') return []
  return [...content.matchAll(conversationImagePattern)].flatMap(([, threadId, name]) =>
    threadId === id ? (generatedImageUrl('agy', id, name!) ?? []) : [],
  )
}

export function parseAgyHistory(content: string, id = '') {
  let contextTokens: number | null = null
  let contextPending = false
  const messages: Message[] = []
  let awaitingResults: (Message | undefined)[] = []
  const foundImages = new Set<string>()
  let unansweredImages: string[] = []
  let imagesFoundAtMs: number | null = null
  const showUnansweredImages = () => {
    if (!unansweredImages.length) return
    messages.push({
      role: 'assistant',
      text: '',
      images: unansweredImages,
      timestampMs: imagesFoundAtMs,
    })
    unansweredImages = []
  }
  for (const row of completeRecords(content)) {
    const timestampMs = Date.parse(row?.created_at) || null
    if (row?.type === 'CHECKPOINT') {
      if (row.status === 'DONE' && row.source === 'SYSTEM') {
        contextTokens = null
        contextPending = true
        showUnansweredImages()
        messages.push({ role: 'compaction', text: '', timestampMs })
      }
      continue
    }
    if (row?.type === 'PLANNER_RESPONSE' && typeof row.input_tokens === 'number') {
      contextTokens = row.input_tokens + (row.cache_read_tokens ?? 0)
      contextPending = false
    }
    if (row?.source !== 'USER_EXPLICIT')
      for (const url of conversationImages(row?.content, id)) {
        if (foundImages.has(url)) continue
        foundImages.add(url)
        unansweredImages.push(url)
        imagesFoundAtMs = timestampMs
      }
    if (row?.type === 'GENERIC') {
      const command = awaitingResults.shift()
      if (command && typeof row.content === 'string') {
        command.output = agyCommandOutput(row.content)
        const durationMs = agyCommandDurationMs(row.content)
        if (durationMs != null) command.durationMs = durationMs
        const exitCode = /^Command exited with code (-?\d+)\./m.exec(
          row.content.split('Command output:')[0]!,
        )?.[1]
        if (exitCode) command.exitCode = Number(exitCode)
        const mcpCallFailed = command.mcpTool && ['ERROR', 'CANCELED'].includes(row.status)
        if (command.exitCode || mcpCallFailed) command.commandFailed = true
      }
    } else if (row?.type === 'USER_INPUT' && row.source === 'USER_EXPLICIT') {
      const text =
        typeof row.content === 'string' &&
        /^<USER_REQUEST>\n([\s\S]*?)\n<\/USER_REQUEST>/.exec(row.content)?.[1]
      showUnansweredImages()
      if (text) messages.push({ role: 'user', text, timestampMs })
    } else if (row?.type === 'PLANNER_RESPONSE' && row.source === 'MODEL') {
      if (typeof row.content === 'string' && row.content) {
        messages.push({
          role: 'assistant',
          text: row.content,
          ...(unansweredImages.length ? { images: unansweredImages } : {}),
          timestampMs,
        })
        unansweredImages = []
      }
      awaitingResults = (Array.isArray(row.tool_calls) ? row.tool_calls : []).map(
        (call: ToolCall) => {
          const message = readToolCall(call, timestampMs)
          if (message) messages.push(message)
          return message
        },
      )
    }
  }
  showUnansweredImages()
  return { messages, contextTokens, contextPending }
}

export function parseAgyUserShellCommands(content: string, id: string) {
  const commands: Message[] = []
  for (const row of completeRecords(content))
    if (
      row?.conversationId === id &&
      row.type === 'shell' &&
      typeof row.display === 'string' &&
      Number.isFinite(row.timestamp)
    )
      commands.push({
        role: 'command',
        text: row.display,
        ranBy: 'user',
        outputUnrecorded: true,
        timestampMs: row.timestamp,
      })
  return commands
}

export function insertByTime(messages: Message[], additions: Message[]) {
  const result = [...messages]
  for (const message of additions) {
    const index = result.findIndex(
      (item) => (item.timestampMs ?? 0) > (message.timestampMs ?? Infinity),
    )
    result.splice(index < 0 ? result.length : index, 0, message)
  }
  return result
}

function transcript(
  id: string,
  name: 'transcript.jsonl' | 'transcript_full.jsonl' = 'transcript.jsonl',
  base = agyHome,
) {
  if (!uuid.test(id)) throw new Error('Invalid session')
  return Bun.file(base + '/brain/' + id + '/.system_generated/logs/' + name)
}

async function readTranscript(id: string, base: string) {
  for (const name of ['transcript_full.jsonl', 'transcript.jsonl'] as const) {
    const file = transcript(id, name, base)
    if (await file.exists()) return file.text()
  }
  return ''
}

export async function readAgyHistory(
  id: string,
  context: ContextUsage | null = null,
  base = agyHome,
) {
  const history = Bun.file(base + '/history.jsonl')
  const { messages, contextPending } = parseAgyHistory(await readTranscript(id, base), id)
  const commands = (await history.exists())
    ? parseAgyUserShellCommands(await history.text(), id)
    : []
  return {
    messages: insertByTime(messages, commands),
    context: contextPending ? null : context,
    modelId: null,
  }
}

function parseAgyCapabilities(prompt: string) {
  const [, instructions, skills] = /^(.*?)<skills>(.*?)<\/skills>/s.exec(prompt) ?? []
  if (instructions === undefined || skills === undefined) return
  const [, servers = ''] = /<mcp_servers>(.*?)<\/mcp_servers>/s.exec(instructions) ?? []
  return {
    skills: Array.from(skills.matchAll(/^- (\S+) \((.+?)\):/gm), (match) => ({
      name: match[1]!,
      path: match[2]!,
    })),
    mcpServers: Array.from(servers.matchAll(/^# (hwcx_)?([^<\n]+)$/gm), (match) => ({
      name: match[2]!,
      givenByHwcx: !!match[1],
    })),
  }
}

async function readAgyCapabilities(id: string, base: string) {
  if (!uuid.test(id)) throw new Error('Invalid session')
  const path = base + '/conversations/' + id + '.db'
  if (!(await Bun.file(path).exists())) return
  const db = new Database(path, { readonly: true })
  try {
    const row = db
      .query<{ data: Uint8Array }, []>(
        `select data from gen_metadata
         where instr(data, cast('</skills>' as blob)) order by idx desc limit 1`,
      )
      .get()
    return row ? parseAgyCapabilities(new TextDecoder().decode(row.data)) : undefined
  } finally {
    db.close()
  }
}

export async function agyCapabilities(
  id: string,
  cwd: string,
  base = agyHome,
  configDir = agyConfigDir,
): Promise<Capabilities | undefined> {
  const recorded = await readAgyCapabilities(id, base)
  if (!recorded) return
  const userServers = await configuredServerNames(
    configDir + '/mcp_config.json',
    JSON.parse,
    (config) => config.mcpServers,
  )
  return {
    skills: groupByOrigin(recorded.skills, ({ path }) =>
      skillFileOrigin(path, cwd, {
        builtinDir: base + '/builtin',
        pluginsDir: configDir + '/plugins',
      }),
    ),
    mcpServers: groupByOrigin(recorded.mcpServers, ({ name, givenByHwcx }) => ({
      source: givenByHwcx ? 'hwcx' : userServers.includes(name) ? 'user' : 'other',
    })),
  }
}

export async function readAgyTitle(id: string, base = agyHome) {
  if (!uuid.test(id)) return null
  const path = base + '/conversation_summaries.db'
  if (!(await Bun.file(path).exists())) return null
  let db: Database | undefined
  try {
    db = new Database(path, { readonly: true })
    const row = db
      .query<{ title: string | null }, [string]>(
        'select title from conversation_summaries where conversation_id = ?',
      )
      .get(id)
    return row?.title?.trim() || null
  } catch {
    return null
  } finally {
    db?.close()
  }
}

export function agyTitle(id: string) {
  return readAgyTitle(id)
}

function stopsPath(dir: string, id: string) {
  if (!uuid.test(id)) throw new Error('Invalid session')
  return dir + '/agy-' + id + '.stops'
}

export function recordAgyStop(dir: string, id: string, time: number) {
  return appendFile(stopsPath(dir, id), time + '\n', { mode: 0o600 })
}

export async function applyAgyStops(dir: string, id: string, messages: Message[]) {
  if (!messages.length) return
  const file = Bun.file(stopsPath(dir, id))
  if (!(await file.exists())) return
  const stops = (await file.text()).trim().split('\n').map(Number)
  let nextStart = Infinity
  let last = messages.at(-1)
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (message.role !== 'user') continue
    const start = message.timestampMs
    if (start == null) break
    if (last && stops.some((time) => time >= start && time < nextStart))
      last.turnEndStatus = 'interrupted'
    nextStart = start
    last = messages[i - 1]
  }
}
