import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Capabilities } from '../../shared/capabilities'
import type { Message } from '../conversation/history'
import { contextUsage } from '../conversation/context'
import { generatedImageUrl } from '../conversation/generated-images'
import { maxThreads, replyExcerpt, threadTitle } from '../conversation/threads'
import {
  configuredServerNames,
  directoriesUpToProjectRoot,
  groupByOrigin,
  skillFileOrigin,
  type CapabilityOrigin,
  type SkillFile,
} from './capability-sources'
import type { Isolation } from '../../shared/isolation'
import { withCodexReader } from '../isolation/codex-program'
import { readHomeFile, withHomeFile } from '../isolation/home-files'
import { homeInside, isolatedHome, sharedInside } from '../isolation/paths'
import { codexHome } from './cli-homes'
import { completeRecords, fileReaderCachedByMtime, jsonMessages } from './records'
import { untaggedSystemPrompt } from '../system-prompt/system-prompt'
import { mcpCallMessage } from './mcp-call'

export type CodexHome = {
  dir: string
  dirSeenByCli: string
  userDirSeenByCli?: string
  withReader?: <T>(read: (command: string[]) => Promise<T>) => Promise<T>
}

export const userCodexHome: CodexHome = { dir: codexHome, dirSeenByCli: codexHome }

export function isolatedCodexHome({
  isolation,
}: {
  isolation: Pick<Isolation, 'browserDisabled'> & { dir: string }
}): CodexHome {
  return {
    dir: isolatedHome(isolation.dir) + '/.codex',
    dirSeenByCli: homeInside + '/.codex',
    userDirSeenByCli: sharedInside,
    withReader: (read) => withCodexReader(isolation, read),
  }
}

type Page<T> = { data: T[]; nextCursor: string | null }
type Thread = {
  model?: string | null
  reasoningEffort?: string | null
  path?: string | null
  id: string
  cwd: string
  name: string | null
  preview: string
  updatedAt: number
}
type Turn = {
  id: string
  status: 'completed' | 'interrupted' | 'failed' | 'inProgress'
  startedAt: number | null
  completedAt: number | null
  durationMs: number | null
  items: ({ id: string } & (
    | {
        type: 'userMessage'
        startedAtMs?: number | null
        content: { type: string; text?: string }[]
      }
    | { type: 'contextCompaction' }
    | { type: 'imageGeneration'; completedAtMs?: number | null; savedPath?: string | null }
    | { type: 'agentMessage'; completedAtMs?: number | null; phase: string; text: string }
    | {
        type: 'commandExecution'
        command: string
        source: string
        status?: string
        exitCode?: number | null
        durationMs?: number | null
        aggregatedOutput?: string | null
        startedAtMs?: number | null
      }
    | {
        type: 'mcpToolCall'
        server: string
        tool: string
        arguments: unknown
        status: string
        result?: { content: { type: string; text?: string }[] } | null
        error?: { message: string } | null
        durationMs?: number | null
        startedAtMs?: number | null
      }
  ))[]
}

function unixMs(seconds: number | null) {
  return seconds == null ? null : seconds * 1000
}

function unquoteShellWord(word: string) {
  let text = ''
  let i = 0
  while (i < word.length) {
    const char = word[i++]!
    if (char === "'") {
      const end = word.indexOf("'", i)
      if (end < 0) return
      text += word.slice(i, end)
      i = end + 1
    } else if (char === '"') {
      while (word[i] !== '"') {
        if (i >= word.length) return
        if (word[i] === '\\' && /["\\$`\n]/.test(word.slice(i + 1, i + 2))) i++
        text += word[i++]
      }
      i++
    } else if (char === '\\') text += word[i++] ?? ''
    else if (/\s/.test(char)) return
    else text += char
  }
  return text
}

export function codexCommandText(command: string) {
  const script = /^\/bin\/(?:ba|z)?sh -lc (.+)$/s.exec(command)?.[1]
  return (script && unquoteShellWord(script)) || command
}

function savedImageUrl(savedPath: string) {
  const [name = '', threadId = '', folder] = savedPath.split('/').reverse()
  if (folder === 'generated_images') return generatedImageUrl('codex', threadId, name)
}

export function codexMessages(turn: Turn) {
  const result: Message[] = []
  let unansweredImages: string[] = []
  let imagesCompletedAtMs: number | null = null
  let imagesId = ''
  for (const item of turn.items) {
    const id = `${turn.id}/${item.id}`
    if (item.type === 'userMessage') {
      const text = item.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('')
      const sentMidTurn = result.some((message) => message.role === 'user')
      if (text)
        result.push({
          id,
          role: 'user',
          text,
          ...(sentMidTurn ? { sentMidTurn } : {}),
          timestampMs: item.startedAtMs ?? unixMs(turn.startedAt),
        })
    } else if (item.type === 'contextCompaction') {
      if (turn.items.length === 1)
        result.push({
          id: id + '/command',
          role: 'user',
          text: '/compact',
          timestampMs: unixMs(turn.startedAt),
        })
      if (turn.items.length !== 1 || turn.status === 'completed')
        result.push({ id, role: 'compaction', text: '', timestampMs: null })
    } else if (item.type === 'imageGeneration') {
      const url = item.savedPath && savedImageUrl(item.savedPath)
      if (!url) continue
      if (!unansweredImages.length) imagesId = id
      unansweredImages.push(url)
      imagesCompletedAtMs = item.completedAtMs ?? null
    } else if (item.type === 'commandExecution') {
      const running = item.status === 'inProgress' && turn.status === 'inProgress'
      result.push({
        id,
        role: 'command',
        text: codexCommandText(item.command),
        ranBy: item.source === 'userShell' ? 'user' : 'agent',
        ...(item.status === 'failed' || item.status === 'declined' || item.exitCode
          ? { commandFailed: true }
          : {}),
        ...(running ? {} : { output: item.aggregatedOutput ?? '' }),
        ...(item.exitCode != null ? { exitCode: item.exitCode } : {}),
        ...(item.durationMs != null ? { durationMs: item.durationMs } : {}),
        timestampMs: item.startedAtMs ?? unixMs(turn.startedAt),
      })
    } else if (item.type === 'mcpToolCall') {
      const call = mcpCallMessage(
        item.server,
        item.tool,
        item.arguments,
        item.startedAtMs ?? unixMs(turn.startedAt),
      )
      if (!call) continue
      call.id = id
      if (item.status !== 'inProgress' || turn.status !== 'inProgress')
        call.output =
          item.error?.message ??
          (item.result?.content ?? []).flatMap((part) => part.text ?? []).join('\n')
      if (item.status === 'failed') call.commandFailed = true
      if (item.durationMs != null) call.durationMs = item.durationMs
      result.push(call)
    } else if (
      item.type === 'agentMessage' &&
      (item.phase === 'final_answer' || turn.status === 'interrupted')
    ) {
      result.push({
        id,
        role: 'assistant',
        text: item.text,
        ...(unansweredImages.length ? { images: unansweredImages } : {}),
        timestampMs: item.completedAtMs ?? unixMs(turn.completedAt),
      })
      unansweredImages = []
    }
  }
  if (unansweredImages.length)
    result.push({
      id: imagesId,
      role: 'assistant',
      text: '',
      images: unansweredImages,
      timestampMs: imagesCompletedAtMs ?? unixMs(turn.completedAt),
    })
  const last = result.at(-1)
  if (last) {
    last.turnEndStatus = turn.status === 'inProgress' ? 'working' : turn.status
    if (last.role === 'assistant' && turn.durationMs != null) last.durationMs = turn.durationMs
  }
  return result
}

type Call = <T>(method: string, params: object) => Promise<T>
type Notified = (method: string) => Promise<void>
type CodexMessage = { id?: number; method?: string; result?: unknown; error?: unknown }

type CodexOptions = { cwd?: string; timeoutMs?: number; command?: string[] }

export async function withCodex<T>(
  read: (call: Call, notified: Notified) => Promise<T>,
  options: CodexOptions = {},
) {
  const proc = Bun.spawn(options.command ?? ['codex', 'app-server', '--stdio'], {
    ...(options.cwd ? { cwd: options.cwd } : {}),
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: options.timeoutMs ?? 15000,
    killSignal: 'SIGKILL',
  })
  const calls = new Map<number, PromiseWithResolvers<unknown>>()
  const notifications = new Map<string, PromiseWithResolvers<void>>()
  let disconnected = false
  let id = 0

  function notificationOf(method: string) {
    const notification = notifications.get(method) ?? Promise.withResolvers<void>()
    notifications.set(method, notification)
    if (disconnected) notification.resolve()
    return notification
  }

  async function receive() {
    try {
      for await (const message of jsonMessages<CodexMessage>(proc.stdout)) {
        if (message.id === undefined) {
          if (message.method) notificationOf(message.method).resolve()
          continue
        }
        const waiting = calls.get(message.id)
        calls.delete(message.id)
        if (message.error) waiting?.reject(new Error('Codex request failed'))
        else waiting?.resolve(message.result)
      }
    } catch (error) {
      console.error('codex app-server', error)
    } finally {
      disconnected = true
      for (const waiting of calls.values()) waiting.reject(new Error('Codex disconnected'))
      for (const notification of notifications.values()) notification.resolve()
    }
  }
  void receive()

  async function call<T>(method: string, params: object): Promise<T> {
    if (disconnected) throw new Error('Codex disconnected')
    const waiting = Promise.withResolvers<unknown>()
    calls.set(++id, waiting)
    proc.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    await proc.stdin.flush()
    return (await waiting.promise) as T
  }

  try {
    await call('initialize', { clientInfo: { name: 'hwcx', version: '0.1.0' } })
    proc.stdin.write('{"method":"initialized","params":{}}\n')
    return await read(call, (method) => notificationOf(method).promise)
  } finally {
    try {
      proc.stdin.end()
    } catch {}
    try {
      proc.kill('SIGKILL')
    } catch {}
  }
}

const threadFilter = {
  sourceKinds: ['cli'],
  sortKey: 'updated_at',
  sortDirection: 'desc',
}

function withCodexHome<T>({ withReader }: CodexHome, read: (call: Call) => Promise<T>) {
  return withReader ? withReader((command) => withCodex(read, { command })) : withCodex(read)
}

function rolloutPath({ path }: Pick<Thread, 'path'>, { dir, dirSeenByCli, withReader }: CodexHome) {
  if (!withReader) return path
  return path?.startsWith(dirSeenByCli + '/') ? dir + path.slice(dirSeenByCli.length) : undefined
}

export function listCodexThreads(cwd: string, home = userCodexHome) {
  return withCodexHome(home, async (call) => {
    const page = await call<Page<Thread>>('thread/list', {
      ...threadFilter,
      cwd,
      limit: maxThreads,
    })
    return Promise.all(
      page.data
        .filter((thread) => thread.cwd === cwd)
        .map(async (thread) => ({
          id: thread.id,
          title: threadTitle(thread.name?.trim() || thread.preview?.trim() || '無題の会話'),
          updatedAt: thread.updatedAt,
          ...codexThreadStats(await readRollout(rolloutPath(thread, home))),
        })),
    )
  })
}

async function readRollout(path?: string | null) {
  const content = path && (await readHomeFile(path).catch(() => undefined))
  return content || ''
}

export function codexThreadStats(content: string) {
  let turns = 0
  let lastReply = ''
  for (const { type, payload } of completeRecords(content)) {
    if (type === 'event_msg' && payload?.type === 'task_started') turns++
    if (
      type === 'response_item' &&
      payload?.type === 'message' &&
      payload.role === 'assistant' &&
      payload.phase === 'final_answer'
    )
      lastReply = payload.content.map((part: { text?: string }) => part.text ?? '').join('')
  }
  return {
    turns,
    contextTokens: codexContext(content)?.tokens ?? null,
    lastReply: replyExcerpt(lastReply),
  }
}

export function codexHistoryMessages(turns: Turn[], active: boolean) {
  return turns.flatMap((turn, index) => {
    if (active && index === turns.length - 1 && turn.status === 'interrupted')
      return codexMessages({ ...turn, status: 'inProgress' })
    return codexMessages(turn)
  })
}

async function findThread(call: Call, threadPrefix: string, cwd: string) {
  let thread: Thread | undefined
  let next: string | null = null
  do {
    const page: Page<Thread> = await call('thread/list', {
      ...threadFilter,
      cwd,
      limit: 100,
      cursor: next,
    })
    for (const candidate of page.data) {
      if (candidate.cwd !== cwd || !candidate.id.startsWith(threadPrefix)) continue
      if (thread) return 'ambiguous'
      thread = candidate
    }
    next = page.nextCursor
  } while (next)
  return thread
}

export function resumableCodexThread(threadPrefix: string, cwd: string) {
  return withCodex(async (call) => {
    const thread = await findThread(call, threadPrefix, cwd)
    if (thread === 'ambiguous') throw new Error('Ambiguous thread')
    return thread?.id
  })
}

function withoutGeneratedImages(turn: Turn): Turn {
  return { ...turn, items: turn.items.filter(({ type }) => type !== 'imageGeneration') }
}

export function readCodexHistory(
  threadPrefix: string,
  cwd: string,
  active: boolean,
  home = userCodexHome,
) {
  return withCodexHome(home, async (call) => {
    const thread = await findThread(call, threadPrefix, cwd)
    if (thread === 'ambiguous') return null
    if (!thread) return { messages: [] as Message[], context: null, modelId: null }

    const turns: Turn[] = []
    let cursor: string | null = null
    do {
      const page: Page<Turn> = await call('thread/turns/list', {
        threadId: thread.id,
        itemsView: 'full',
        sortDirection: 'desc',
        limit: 50,
        cursor,
      })
      turns.push(...(home.withReader ? page.data.map(withoutGeneratedImages) : page.data))
      cursor = page.nextCursor
    } while (cursor)
    return {
      sessionId: thread.id,
      messages: codexHistoryMessages(turns.reverse(), active),
      context: await readCodexContextFromTail(rolloutPath(thread, home)),
      modelId: null,
      selection: { model: thread.model ?? undefined, effort: thread.reasoningEffort ?? undefined },
    }
  })
}

export function codexContext(content: string) {
  for (const line of content.split('\n').reverse()) {
    if (
      !line.includes('"token_count"') &&
      !line.includes('"compacted"') &&
      !line.includes('"ContextCompaction"')
    )
      continue
    let row
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (row.type === 'compacted') return null
    if (row.type !== 'event_msg') continue
    if (row.payload?.type === 'item_completed' && row.payload.item?.type === 'ContextCompaction')
      return null
    if (row.payload?.type !== 'token_count') continue
    const info = row.payload.info
    if (info) return contextUsage(info.last_token_usage?.total_tokens, info.model_context_window)
  }
  return undefined
}

export async function readCodexContextFromTail(path?: string | null) {
  if (!path) return null
  const usage = await withHomeFile(path, contextFromTail).catch(() => null)
  return usage ?? null
}

async function contextFromTail(path: string) {
  const file = Bun.file(path)
  let suffix = ''
  for (let end = file.size; end > 0;) {
    const start = Math.max(0, end - 65536)
    const chunk = (await file.slice(start, end).text()) + suffix
    const boundary = start === 0 ? 0 : chunk.indexOf('\n') + 1
    if (boundary || !start) {
      const usage = codexContext(chunk.slice(boundary))
      if (usage !== undefined) return usage
    }
    suffix = boundary ? chunk.slice(0, boundary) : chunk
    end = start
  }
}

type DeveloperMessage = { role?: string; type?: string; content?: { text?: string }[] }

export function parseCodexSystemPrompt(content: string) {
  let prompt: string | undefined
  function read(message: DeveloperMessage) {
    if (message.type !== 'message' || message.role !== 'developer') return
    for (const { text = '' } of message.content ?? [])
      prompt = untaggedSystemPrompt(text) ?? prompt ?? ''
  }
  for (const line of content.split('\n')) {
    if (!line.includes('"developer"')) continue
    for (const { type, payload } of completeRecords(line)) {
      if (type === 'response_item') read(payload)
      if (type !== 'compacted' || !payload.replacement_history) continue
      prompt = undefined
      payload.replacement_history.forEach(read)
    }
  }
  return prompt
}

const readCodexSystemPrompt = fileReaderCachedByMtime(parseCodexSystemPrompt)
const readCodexStats = fileReaderCachedByMtime(codexThreadStats)
const knownRollouts = new Map<string, string>()

async function findRollout(threadPrefix: string, { dir } = userCodexHome) {
  const sessionsDir = dir + '/sessions'
  const key = sessionsDir + '/' + threadPrefix
  const known = knownRollouts.get(key)
  if (known) return known
  if (!existsSync(sessionsDir)) return
  for await (const path of new Bun.Glob(`*/*/*/rollout-*-${threadPrefix}*.jsonl`).scan({
    cwd: sessionsDir,
    absolute: true,
  })) {
    knownRollouts.set(key, path)
    return path
  }
}

export async function codexSystemPrompt(threadPrefix: string) {
  const path = await findRollout(threadPrefix)
  return path ? readCodexSystemPrompt(path) : undefined
}

export async function promptedCodexThread(threadPrefix: string, home: CodexHome) {
  const path = await findRollout(threadPrefix, home)
  if (!path || !(await readCodexStats(path))?.turns) return
  return /-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/.exec(path)?.[1]
}

function applyToolNamespaces(mcpServers: Set<string>, announcement: string) {
  let removing = false
  for (const line of announcement.split('\n')) {
    if (/^(?:Deferred|No deferred) tool namespaces/.test(line)) mcpServers.clear()
    if (line.endsWith(' tool namespaces:')) removing = line.startsWith('Removed')
    const name = /^- mcp__([^:]+)/.exec(line)?.[1]
    if (!name) continue
    if (removing) mcpServers.delete(name)
    else mcpServers.add(name)
  }
}

function listedSkillFiles(instructions: string): SkillFile[] {
  const roots = new Map(
    Array.from(instructions.matchAll(/^- `(\w+)` = `(.+)`$/gm), (match) => [match[1]!, match[2]!]),
  )
  return Array.from(instructions.matchAll(/^- (\S+): .*\(file: (.+)\)$/gm), (match) => ({
    name: match[1]!,
    path: match[2]!.replace(/^\w+(?=\/)/, (alias) => roots.get(alias) ?? alias),
  }))
}

export function parseCodexCapabilities(content: string) {
  let recorded = false
  let skills: SkillFile[] = []
  const mcpServers = new Set<string>()
  function read(message: DeveloperMessage) {
    if (message.type !== 'message' || message.role !== 'developer') return
    for (const { text = '' } of message.content ?? []) {
      if (text.startsWith('<skills_instructions>')) skills = listedSkillFiles(text)
      else if (text.startsWith('<tools>')) applyToolNamespaces(mcpServers, text)
      else continue
      recorded = true
    }
  }
  for (const line of content.split('\n')) {
    if (!line.includes('"developer"')) continue
    for (const { type, payload } of completeRecords(line)) {
      if (type === 'response_item') read(payload)
      if (type === 'compacted') payload.replacement_history?.forEach(read)
    }
  }
  if (recorded) return { skills, mcpServers: [...mcpServers] }
}

const readCodexCapabilities = fileReaderCachedByMtime(parseCodexCapabilities)

export async function codexMcpOrigins(cwd: string, givenServers: string[], home = codexHome) {
  const serversIn = (directory: string) =>
    configuredServerNames(
      directory + '/config.toml',
      Bun.TOML.parse,
      (config) => config.mcp_servers,
    )
  const projectDirectories = directoriesUpToProjectRoot(cwd)
    .map((directory) => join(directory, '.codex'))
    .filter((directory) => directory !== home)
  const [user, project] = await Promise.all([
    serversIn(home),
    Promise.all(projectDirectories.map(serversIn)).then((names) => names.flat()),
  ])
  const isNamedIn = (servers: string[], name: string) =>
    servers.some((server) => server.replace(/[^a-zA-Z0-9_]/g, '_') === name.replaceAll('-', '_'))
  return (name: string): CapabilityOrigin => {
    if (isNamedIn(['hwcx', ...givenServers], name)) return { source: 'hwcx' }
    if (/^codex_apps(?:__|$)/.test(name)) return { source: 'connector' }
    if (isNamedIn(project, name)) return { source: 'project' }
    if (isNamedIn(user, name)) return { source: 'user' }
    return { source: name === 'codex_tui' ? 'builtin' : 'other' }
  }
}

export async function codexCapabilities(
  threadPrefix: string,
  cwd: string,
  givenServers: string[],
  home = userCodexHome,
): Promise<Capabilities | undefined> {
  const path = await findRollout(threadPrefix, home)
  const recorded = path && (await readCodexCapabilities(path))
  if (!recorded) return
  const mcpOriginOf = await codexMcpOrigins(cwd, givenServers, home.dir)
  return {
    skills: groupByOrigin(recorded.skills, ({ path }) =>
      skillFileOrigin(
        path,
        cwd,
        {
          builtinDir: home.dirSeenByCli + '/skills/.system',
          pluginsDir: home.dirSeenByCli + '/plugins',
        },
        home.userDirSeenByCli,
      ),
    ),
    mcpServers: groupByOrigin(
      recorded.mcpServers.map((name) => ({ name })),
      ({ name }) => mcpOriginOf(name),
    ),
  }
}

export function threadPrefixFromTitle(title: string) {
  return /^([0-9a-f-]{18,36})(?:\.\.\.)?$/.exec(title)?.[1]
}

export function codexRejectedCommand(screen: string, command: string) {
  const input = screen.split('\n').findLast((line) => line.startsWith('›'))
  return input?.split(/\s+/)[1] === command && screen.includes(`Unrecognized command '${command}'`)
}

export function codexConversationLocked(screen: string) {
  const footer = screen.trimEnd().split('\n').slice(-6)
  return (
    footer.some((line) => /🔒\s+This conversation is open in another app/.test(line)) &&
    footer.some((line) => line.includes('Close it there and press R to continue here.')) &&
    /r retry\s+f fork/.test(footer.at(-1) ?? '')
  )
}
