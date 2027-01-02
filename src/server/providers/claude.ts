import { contextUsage } from '../conversation/context'
import { homedir } from 'node:os'
import { readdir, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { existsSync } from 'node:fs'
import type { Capabilities } from '../../shared/capabilities'
import { readHomeFile, readHomeJson, withHomeFile } from '../isolation/home-files'
import { isolatedHome } from '../isolation/paths'
import type { Message } from '../conversation/history'
import { unwrapPastedContent } from '../conversation/pasted-content'
import {
  configuredServerNames,
  groupByOrigin,
  selfAndAncestors,
  type CapabilityOrigin,
} from './capability-sources'
import { claudeConfigFile, claudeHome } from './cli-homes'
import { completeRecords, fileReaderCachedByMtime } from './records'
import { untaggedSystemPrompt } from '../system-prompt/system-prompt'
import { promptCacheTracker, syntheticModel } from './claude-cache'
import { uuidPattern as uuid } from '../uuid'
import { maxThreads, replyExcerpt, threadTitle, type ThreadSummary } from '../conversation/threads'
import { mcpCallMessage } from './mcp-call'

export const contextDir = homedir() + '/.local/share/hwcx/claude-context'
export const claudeLogsDir = claudeHome + '/projects'
export const logFolderName = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-')

export type ClaudeHome = { dir: string; contextDir: string }
export const userClaudeHome: ClaudeHome = { dir: claudeHome, contextDir }

export function claudeHomeOf({ isolation }: { isolation?: { dir: string } }): ClaudeHome {
  if (!isolation) return userClaudeHome
  const dir = isolatedHome(isolation.dir) + '/.claude'
  return { dir, contextDir: dir + '/hwcx-context' }
}

const projectDir = (cwd: string, { dir }: ClaudeHome) => dir + '/projects/' + logFolderName(cwd)
const transcriptPath = (id: string, cwd: string, home: ClaudeHome) =>
  projectDir(cwd, home) + '/' + id + '.jsonl'

export async function claudeSession(pid: number, cwd: string) {
  const file = Bun.file(claudeHome + '/sessions/' + pid + '.json')
  if (!(await file.exists())) return
  const data = await file.json()
  if (data.pid === pid && data.cwd === cwd && uuid.test(data.sessionId))
    return String(data.sessionId)
}

export async function onlyClaudeSession({ dir }: ClaudeHome, cwd: string) {
  for (const name of await namesIn(dir + '/sessions')) {
    if (!/^\d+\.json$/.test(name)) continue
    const data = await readHomeJson(dir + '/sessions/' + name)
    if (data?.cwd === cwd && uuid.test(data.sessionId)) return String(data.sessionId)
  }
}

function isClearCommandOpeningSession(body: string) {
  return body.startsWith('<command-name>/clear</command-name>')
}

function textContent(content: unknown) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
}

type TranscriptRow = ReturnType<typeof JSON.parse>

type HistoryState = {
  givenMcpServers: string[]
  messages: Message[]
  agentCommands: Map<string, Message>
  compactTrigger: string | undefined
  modelId: string | null
  contextTokens: number | null
}

const userShellInput = /^<bash-input>([\s\S]*)<\/bash-input>$/
const userShellOutput =
  /^<bash-stdout>([\s\S]*)<\/bash-stdout><bash-stderr>([\s\S]*)<\/bash-stderr>$/
const userSlashCommand =
  /^<command-name>(\/[^<]+)<\/command-name>\s*<command-message>[\s\S]*?<\/command-message>\s*<command-args>([\s\S]*)<\/command-args>$/
const userSkillRun =
  /^<command-message>[^<]*<\/command-message>\s*<command-name>(\/[^<]+)<\/command-name>(?:\s*<command-args>([\s\S]*)<\/command-args>)?$/
const userSlashOutput = /^<local-command-stdout>([\s\S]*)<\/local-command-stdout>$/
const interruptedPrompt = /^\[Request interrupted by user(?: for tool use)?\]$/

const taskNotification =
  /^<task-notification>([\s\S]*?)<summary>([\s\S]*)<\/summary>([\s\S]*)<\/task-notification>$/
const summaryWithQuotedTaskName = /^[^"]*"([\s\S]*)"([^"]*)$/

function parseTaskNotification(body: string): Pick<Message, 'text' | 'taskStatus' | 'output'> {
  const [, header, summary, details] = taskNotification.exec(body.trim()) ?? []
  if (!header || !summary) return { text: body, output: '' }
  const [, taskName, outcome] = summaryWithQuotedTaskName.exec(summary) ?? []
  return {
    text: taskName || summary,
    taskStatus: /<status>(\w+)<\/status>/.exec(header)?.[1],
    output: [outcome, details?.replace(/<\/?(?:event|note|result)>/g, '')]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join('\n\n'),
  }
}

function readSystemRow(row: TranscriptRow, state: HistoryState) {
  if (row.subtype === 'compact_boundary') {
    state.compactTrigger = row.compactMetadata?.trigger
    state.messages.push({
      role: 'compaction',
      text: '',
      timestampMs: Date.parse(row.timestamp) || null,
    })
    state.contextTokens = null
    return
  }
  if (
    row.subtype === 'local_command' &&
    row.commandRun?.command === 'compact' &&
    row.content === '<local-command-stdout>Not enough messages to compact.</local-command-stdout>'
  ) {
    const last = state.messages.at(-1)
    if (last?.role === 'user' && /^\/compact(?:\s|$)/.test(last.text)) {
      last.turnEndStatus = 'failed'
      last.failureReason = 'メッセージが少ないため圧縮できません'
    }
  }
}

function readAttachmentRow(row: TranscriptRow, messages: Message[]) {
  if (
    row.attachment?.type !== 'queued_command' ||
    row.attachment.commandMode !== 'prompt' ||
    row.attachment.origin?.kind !== 'human' ||
    typeof row.attachment.prompt !== 'string'
  )
    return
  messages.push({
    role: 'user',
    text: row.attachment.prompt,
    sentMidTurn: true,
    timestampMs: Date.parse(row.timestamp) || null,
  })
}

function readAssistantMetadata(message: TranscriptRow, state: HistoryState) {
  if (/^claude-[a-z0-9.-]+$/.test(message.model)) state.modelId = message.model
  const usage = message.usage
  if (usage && message.model !== syntheticModel)
    state.contextTokens =
      (usage.input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0)
}

function readUserNotification(
  row: TranscriptRow,
  body: string,
  timestampMs: number | null,
  messages: Message[],
) {
  if (row.origin?.kind !== 'task-notification') return false
  messages.push({ role: 'notification', ...parseTaskNotification(body), timestampMs })
  return true
}

function readUserShell(body: string, timestampMs: number | null, messages: Message[]) {
  const shellInput = userShellInput.exec(body)
  if (shellInput) {
    messages.push({
      role: 'command',
      text: shellInput[1]!,
      ranBy: 'user',
      timestampMs,
    })
    return true
  }
  const shellOutput = userShellOutput.exec(body)
  if (shellOutput) {
    const last = messages.at(-1)
    if (last?.role === 'command' && last.ranBy === 'user')
      last.output = [shellOutput[1], shellOutput[2]].filter(Boolean).join('\n')
    return true
  }
  return false
}

function insertCompactCommand(text: string, timestampMs: number | null, state: HistoryState) {
  const boundary = state.messages.at(-1)
  const beforeBoundary =
    boundary?.role === 'compaction' &&
    (state.compactTrigger === 'manual' || state.compactTrigger == null) &&
    (timestampMs != null && boundary.timestampMs != null
      ? timestampMs <= boundary.timestampMs
      : state.compactTrigger === 'manual')
  state.messages.splice(state.messages.length - Number(beforeBoundary), 0, {
    role: 'user',
    text,
    timestampMs,
  })
}

function readUserSlashCommand(body: string, timestampMs: number | null, state: HistoryState) {
  const slashCommand = userSlashCommand.exec(body)
  if (slashCommand) {
    const text = [slashCommand[1], slashCommand[2]!.trim()].filter(Boolean).join(' ')
    if (slashCommand[1] === '/compact') insertCompactCommand(text, timestampMs, state)
    else
      state.messages.push({
        role: 'command',
        text,
        ranBy: 'user',
        slashCommand: true,
        timestampMs,
      })
    return true
  }
  const slashOutput = userSlashOutput.exec(body)
  if (slashOutput) {
    const last = state.messages.at(-1)
    if (last?.slashCommand) last.output = Bun.stripANSI(slashOutput[1]!).trim()
    return true
  }
  return false
}

function typedSkillRun(text: string) {
  const [, command, args = ''] = userSkillRun.exec(text) ?? []
  return command && [command, args.trim()].filter(Boolean).join(' ')
}

function splitMcpToolName(name: string, givenServers: string[]) {
  function toolOf(server: string) {
    const prefix = `mcp__${server}__`
    return name.startsWith(prefix) ? name.slice(prefix.length) : ''
  }
  const longestFirst = givenServers.toSorted((a, b) => b.length - a.length)
  const server = longestFirst.find(toolOf) ?? /^mcp__(.+?)__./.exec(name)?.[1]
  if (server) return { server, tool: toolOf(server) }
}

function readToolCall(
  part: TranscriptRow,
  timestampMs: number | null,
  givenMcpServers: string[],
): Message | undefined {
  const mcp = splitMcpToolName(part.name, givenMcpServers)
  if (mcp) return mcpCallMessage(mcp.server, mcp.tool, part.input, timestampMs)
  if (part.name !== 'Bash' || typeof part.input?.command !== 'string') return
  return {
    role: 'command',
    text: part.input.command,
    ranBy: 'agent',
    ...(typeof part.input.description === 'string' && part.input.description
      ? { description: part.input.description }
      : {}),
    timestampMs,
  }
}

function readToolParts(body: unknown[], timestampMs: number | null, state: HistoryState) {
  for (const part of body as TranscriptRow[]) {
    if (part.type === 'tool_use') {
      const call = readToolCall(part, timestampMs, state.givenMcpServers)
      if (call) {
        call.id = part.id
        state.agentCommands.set(part.id, call)
        state.messages.push(call)
      }
    }
    const command = part.type === 'tool_result' && state.agentCommands.get(part.tool_use_id)
    if (command) {
      command.output = textContent(part.content)
      if (part.is_error) command.commandFailed = true
      const exitCode = part.is_error && /^Exit code (\d+)/.exec(command.output)?.[1]
      if (exitCode) command.exitCode = Number(exitCode)
      if (command.timestampMs != null && timestampMs != null)
        command.durationMs = timestampMs - command.timestampMs
    }
  }
}

function readMessageRow(row: TranscriptRow, state: HistoryState) {
  const role = row.type
  if (row.isMeta || row.isCompactSummary || row.message?.role !== role) return
  if (role === 'assistant') readAssistantMetadata(row.message, state)
  const body = row.message.content
  const timestampMs = Date.parse(row.timestamp) || null
  if (role === 'user' && typeof body === 'string') {
    if (
      isClearCommandOpeningSession(body) ||
      readUserNotification(row, body, timestampMs, state.messages) ||
      readUserShell(body, timestampMs, state.messages) ||
      readUserSlashCommand(body, timestampMs, state)
    )
      return
  }
  const recordedText = textContent(body)
  const text = (role === 'user' && typedSkillRun(recordedText)) || recordedText
  if (role === 'user' && interruptedPrompt.test(text)) {
    const last = state.messages.at(-1)
    if (last) last.turnEndStatus = 'interrupted'
    return
  }
  if (text)
    state.messages.push({
      role,
      text,
      timestampMs,
      ...(row.isApiErrorMessage ? { turnEndStatus: 'failed' as const } : {}),
    })
  if (Array.isArray(body)) readToolParts(body, timestampMs, state)
}

function identifyMessagesAddedByRow(messages: Message[], countBefore: number, rowId: string) {
  const insertedBeforeBoundary = Math.max(0, countBefore - 1)
  for (const message of messages.slice(insertedBeforeBoundary)) message.id ??= rowId
}

export function parseClaudeHistory(
  content: string,
  id: string,
  cwd: string,
  givenMcpServers: string[] = [],
) {
  const state: HistoryState = {
    givenMcpServers,
    messages: [],
    agentCommands: new Map(),
    compactTrigger: undefined,
    modelId: null,
    contextTokens: null,
  }
  const promptCache = promptCacheTracker(id)
  let startedCwd: string | undefined
  let position = 0
  for (const row of completeRecords(content)) {
    position++
    promptCache.read(row)
    if (row.sessionId !== id || row.isSidechain) continue
    startedCwd ??= row.cwd
    if (startedCwd && startedCwd !== cwd) continue
    const countBefore = state.messages.length
    if (row.type === 'system') readSystemRow(row, state)
    else if (row.type === 'attachment') readAttachmentRow(row, state.messages)
    else if (row.type === 'user' || row.type === 'assistant') readMessageRow(row, state)
    identifyMessagesAddedByRow(state.messages, countBefore, row.uuid ?? `${row.type}-${position}`)
  }
  return {
    messages: state.messages,
    modelId: state.modelId,
    contextTokens: state.contextTokens,
    cacheExpiresAt: promptCache.expiresAt,
  }
}

export function hasUnknownClaudeCommand(content: string, command: string, sinceMs: number) {
  for (const row of completeRecords(content))
    if (
      row.type === 'system' &&
      row.subtype === 'informational' &&
      typeof row.content === 'string' &&
      row.content.startsWith('Unknown command: ' + command) &&
      Date.parse(row.timestamp) >= sinceMs
    )
      return true
  return false
}

export async function claudeRejectedCommand(
  id: string,
  cwd: string,
  command: string,
  sinceMs: number,
  home = userClaudeHome,
) {
  const content = await readHomeFile(transcriptPath(id, cwd, home))
  return content !== undefined && hasUnknownClaudeCommand(content, command, sinceMs)
}

function claudeInput(screen: string) {
  return screen
    .split('\n')
    .findLast((line) => line.startsWith('❯'))
    ?.slice(1)
    .trim()
}

export function claudeReturnedCompact(screen: string) {
  const input = claudeInput(screen)
  return input === '/compact' || input === '/compact  <optional custom summarization instructions>'
}

export function claudeReturnedPrompt(screen: string, messages: Message[]) {
  const last = messages.at(-1)
  if (last?.role !== 'user' || last.turnEndStatus) return
  const prompt = unwrapPastedContent(last.text)
  const input = claudeInput(screen)
  if (input && (input.startsWith('[Pasted text #') || prompt.startsWith(input))) return prompt
}

export function claudeContext(
  contextTokens: number | null,
  saved: { tokens?: number; window: number; compactAt?: number } | null,
) {
  if (!saved) return null
  const turnCompleted = saved.tokens !== undefined
  return contextUsage(contextTokens, saved.window, turnCompleted ? saved.compactAt : undefined)
}

export async function readClaudeHistory(
  id: string,
  cwd: string,
  givenMcpServers?: string[],
  home = userClaudeHome,
) {
  if (!uuid.test(id)) throw new Error('Invalid session')
  const content = (await readHomeFile(transcriptPath(id, cwd, home))) ?? ''
  const history = parseClaudeHistory(content, id, cwd, givenMcpServers)
  const saved = await readHomeJson(home.contextDir + '/' + id + '.json')
  return { ...history, context: claudeContext(history.contextTokens, saved) }
}

function lastLinkedPullRequest(content: string, id: string) {
  const lines = content.split('\n').filter((line) => line.includes('"pr-link"'))
  for (const row of completeRecords(lines.reverse().join('\n')))
    if (row.type === 'pr-link' && row.sessionId === id && Number.isInteger(row.prNumber))
      return Number(row.prNumber)
}

function summarizeThread(content: string, id: string, cwd: string): ThreadSummary | null {
  const { messages, contextTokens } = parseClaudeHistory(content, id, cwd)
  const userMessages = messages.filter((message) => message.role === 'user')
  if (!userMessages[0]) return null
  return {
    id,
    title: threadTitle(userMessages[0].text),
    updatedAt: (messages.at(-1)?.timestampMs ?? 0) / 1000,
    turns: userMessages.filter((message) => !message.sentMidTurn).length,
    contextTokens,
    lastReply: replyExcerpt(messages.findLast((message) => message.role === 'assistant')?.text),
    pullRequest: lastLinkedPullRequest(content, id),
  }
}

const knownSummaries = new Map<string, { mtimeMs: number; summary: ThreadSummary | null }>()

async function readThreadSummary(path: string, mtimeMs: number, id: string, cwd: string) {
  const key = cwd + ':' + path
  const known = knownSummaries.get(key)
  if (known?.mtimeMs === mtimeMs) return known.summary
  const content = await readHomeFile(path)
  if (content === undefined) return null
  const summary = summarizeThread(content, id, cwd)
  knownSummaries.set(key, { mtimeMs, summary })
  return summary
}

export function namesIn(directory: string) {
  return readdir(directory).catch((error) => {
    if (error.code === 'ENOENT') return [] as string[]
    throw error
  })
}

export async function listThreadsIn(directory: string, cwd: string) {
  const names = await namesIn(directory)
  const files = await Promise.all(
    names
      .filter((name) => name.endsWith('.jsonl') && uuid.test(name.slice(0, -6)))
      .map(async (name) => {
        const path = directory + '/' + name
        return { id: name.slice(0, -6), path, mtimeMs: (await stat(path)).mtimeMs }
      }),
  )
  const threads: ThreadSummary[] = []
  for (const { id, path, mtimeMs } of files.sort((a, b) => b.mtimeMs - a.mtimeMs)) {
    const summary = await readThreadSummary(path, mtimeMs, id, cwd)
    if (summary) threads.push(summary)
    if (threads.length === maxThreads) break
  }
  return threads.sort((a, b) => b.updatedAt - a.updatedAt)
}

const readCacheExpiry = fileReaderCachedByMtime((content, path) => {
  const promptCache = promptCacheTracker(basename(path, '.jsonl'))
  for (const row of completeRecords(content)) promptCache.read(row)
  return promptCache.expiresAt
})

export async function claudeCacheExpiry(id: string, cwd: string, home = userClaudeHome) {
  return (await readCacheExpiry(transcriptPath(id, cwd, home))) ?? null
}

export function claudeRunsOnlyBackgroundTasks(statusMessage: string) {
  return /^\d+ .*\b(?:shell|monitor)s? still running$/.test(statusMessage)
}

export function parseClaudeTurnTimes(content: string) {
  let promptedAtMs: number | undefined
  let repliedAtMs: number | undefined
  for (const row of completeRecords(content)) {
    if (row.isSidechain || row.isMeta) continue
    const timestampMs = Date.parse(row.timestamp) || undefined
    if (row.type === 'assistant') repliedAtMs = timestampMs
    else if (row.type === 'user' && row.origin?.kind === 'human') promptedAtMs = timestampMs
  }
  return { promptedAtMs, repliedAtMs }
}

const readClaudeTurnTimes = fileReaderCachedByMtime(parseClaudeTurnTimes)

export function claudeTurnTimes(id: string, cwd: string, home = userClaudeHome) {
  return readClaudeTurnTimes(transcriptPath(id, cwd, home))
}

export function parseClaudeSystemPrompt(content: string) {
  let prompt: string | undefined
  for (const line of content.split('\n')) {
    if (!line.includes('"prompt_snapshot"') && !line.includes('"compact_boundary"')) continue
    for (const row of completeRecords(line)) {
      if (row.isSidechain) continue
      if (row.subtype === 'compact_boundary') prompt = undefined
      else if (row.attachment?.type === 'prompt_snapshot')
        prompt = untaggedSystemPrompt([row.attachment.systemPrompt].flat().join('\n')) ?? ''
    }
  }
  return prompt
}

const readClaudeSystemPrompt = fileReaderCachedByMtime(parseClaudeSystemPrompt)

export function claudeSystemPrompt(id: string, cwd: string, home = userClaudeHome) {
  return readClaudeSystemPrompt(transcriptPath(id, cwd, home))
}

const capabilityRecord = /"(?:skill_listing|deferred_tools_delta|prompt_snapshot)"/

export function parseClaudeCapabilities(content: string) {
  let recorded = false
  let skills: string[] = []
  let loadedTools: string[] = []
  const deferredTools = new Set<string>()
  for (const line of content.split('\n')) {
    if (!capabilityRecord.test(line)) continue
    for (const { isSidechain, attachment } of completeRecords(line)) {
      if (isSidechain) continue
      if (attachment?.type === 'skill_listing')
        skills = [...(attachment.isInitial ? [] : skills), ...(attachment.names ?? [])]
      else if (attachment?.type === 'deferred_tools_delta') {
        for (const name of attachment.removedNames ?? []) deferredTools.delete(name)
        for (const name of attachment.addedNames ?? []) deferredTools.add(name)
      } else if (attachment?.type === 'prompt_snapshot') {
        const tools: { name: string }[] = attachment.tools ?? []
        loadedTools = [...(attachment.leadingTools ?? []), ...tools.map(({ name }) => name)]
      } else continue
      recorded = true
    }
  }
  if (recorded) return { skills: [...new Set(skills)], tools: [...loadedTools, ...deferredTools] }
}

export function mcpServersOf(tools: string[], givenServers: string[]) {
  return [...new Set(tools.flatMap((tool) => splitMcpToolName(tool, givenServers)?.server ?? []))]
}

const readClaudeCapabilities = fileReaderCachedByMtime(parseClaudeCapabilities)

const builtinMcpServers = [
  'claude-artifacts',
  'claude-code-remote',
  'claude-in-chrome',
  'computer-use',
  'easel',
  'memory',
  'plugin-authoring',
]

export function claudeSkillOrigin(name: string, cwd: string, home = claudeHome): CapabilityOrigin {
  const path = name.replaceAll(':', '/')
  const definedIn = (directory: string) =>
    existsSync(`${directory}/skills/${path}/SKILL.md`) ||
    existsSync(`${directory}/commands/${path}.md`)
  if (definedIn(home)) return { source: 'user' }
  if (selfAndAncestors(cwd).some((directory) => definedIn(directory + '/.claude')))
    return { source: 'project' }
  const [prefix, skill] = name.split(':')
  if (!skill) return { source: 'builtin' }
  if (prefix === 'anthropic-skills') return { source: 'claude-ai' }
  if (prefix!.includes('/')) return { source: 'project' }
  return { source: 'plugin', plugin: prefix }
}

export async function claudeMcpOrigins(
  cwd: string,
  givenServers: string[],
  configFile = claudeConfigFile,
) {
  const directories = selfAndAncestors(cwd)
  const [user, local, shared] = await Promise.all([
    configuredServerNames(configFile, JSON.parse, (config) => config.mcpServers),
    configuredServerNames(configFile, JSON.parse, (config) =>
      Object.assign(
        {},
        ...directories.map((directory) => config.projects?.[directory]?.mcpServers),
      ),
    ),
    Promise.all(
      directories.map((directory) =>
        configuredServerNames(directory + '/.mcp.json', JSON.parse, (config) => config.mcpServers),
      ),
    ),
  ])
  const nameInTools = (name: string) => name.replace(/[^a-zA-Z0-9_-]/g, '_')
  const userServers = new Set(user.map(nameInTools))
  const projectServers = new Set([...local, ...shared.flat()].map(nameInTools))
  return (name: string): CapabilityOrigin => {
    if (name === 'hwcx' || givenServers.includes(name)) return { source: 'hwcx' }
    if (name.startsWith('claude_ai_')) return { source: 'connector' }
    const plugin = /^plugin_([^_]+)_/.exec(name)?.[1]
    if (plugin) return { source: 'plugin', plugin }
    if (projectServers.has(name)) return { source: 'project' }
    if (userServers.has(name)) return { source: 'user' }
    return { source: builtinMcpServers.includes(name) ? 'builtin' : 'other' }
  }
}

export async function claudeCapabilities(
  id: string,
  cwd: string,
  givenServers: string[],
  home = userClaudeHome,
): Promise<Capabilities | undefined> {
  const recorded = await readClaudeCapabilities(transcriptPath(id, cwd, home))
  if (!recorded) return
  const mcpOriginOf = await claudeMcpOrigins(cwd, givenServers)
  return {
    skills: groupByOrigin(
      recorded.skills.map((name) => ({ name })),
      ({ name }) => claudeSkillOrigin(name, cwd),
    ),
    mcpServers: groupByOrigin(
      mcpServersOf(recorded.tools, givenServers).map((name) => ({ name })),
      ({ name }) => mcpOriginOf(name),
    ),
  }
}

const titleTailBytes = 256 * 1024
const knownTitles = new Map<string, string>()

function lastAiTitle(content: string) {
  let title: string | undefined
  for (const row of completeRecords(content))
    if (row.type === 'ai-title' && typeof row.aiTitle === 'string' && row.aiTitle.trim())
      title = row.aiTitle.trim()
  return title
}

export async function readClaudeTitle(path: string) {
  const title = await withHomeFile(path, async (opened) => {
    const file = Bun.file(opened)
    return (
      lastAiTitle(await file.slice(-titleTailBytes).text()) ??
      knownTitles.get(path) ??
      lastAiTitle(await file.text())
    )
  })
  if (!title) return null
  knownTitles.set(path, title)
  return title
}

export function claudeTitle(id: string, cwd: string, home = userClaudeHome) {
  return readClaudeTitle(transcriptPath(id, cwd, home))
}

export function listClaudeThreads(cwd: string, home = userClaudeHome) {
  return listThreadsIn(projectDir(cwd, home), cwd)
}
