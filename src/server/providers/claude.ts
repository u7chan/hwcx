import { contextUsage } from '../conversation/context'
import { homedir } from 'node:os'
import { readdir, stat } from 'node:fs/promises'
import type { Message } from '../conversation/history'
import { unwrapPastedContent } from '../conversation/pasted-content'
import { completeRecords } from './records'
import { promptCacheTracker } from './claude-cache'
import { uuidPattern as uuid } from '../uuid'
import { maxThreads, threadTitle, type ThreadSummary } from '../conversation/threads'

export const contextDir = homedir() + '/.local/share/hwcx/claude-context'
const root = process.env.CLAUDE_CONFIG_DIR || homedir() + '/.claude'
const projectDir = (cwd: string) => root + '/projects/' + cwd.replace(/[^a-zA-Z0-9]/g, '-')

export async function claudeSession(pid: number, cwd: string) {
  const file = Bun.file(root + '/sessions/' + pid + '.json')
  if (!(await file.exists())) return
  const data = await file.json()
  if (data.pid === pid && data.cwd === cwd && uuid.test(data.sessionId))
    return String(data.sessionId)
}

function isClearCommandOpeningSession(body: unknown) {
  return typeof body === 'string' && body.startsWith('<command-name>/clear</command-name>')
}

function toolOutput(content: unknown) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
}

const userShellInput = /^<bash-input>([\s\S]*)<\/bash-input>$/
const userShellOutput =
  /^<bash-stdout>([\s\S]*)<\/bash-stdout><bash-stderr>([\s\S]*)<\/bash-stderr>$/
const userSlashCommand =
  /^<command-name>(\/[^<]+)<\/command-name>\s*<command-message>[\s\S]*?<\/command-message>\s*<command-args>([\s\S]*)<\/command-args>$/
const userSlashOutput = /^<local-command-stdout>([\s\S]*)<\/local-command-stdout>$/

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

export function parseClaudeHistory(content: string, id: string, cwd: string) {
  const messages: Message[] = []
  const agentCommands = new Map<string, Message>()
  let compactedAt = 0
  let compactTrigger: string | undefined
  let modelId: string | null = null
  let contextTokens: number | null = null
  const promptCache = promptCacheTracker(id)
  for (const row of completeRecords(content)) {
    promptCache.read(row)
    if (
      row.type === 'system' &&
      row.subtype === 'compact_boundary' &&
      row.sessionId === id &&
      !row.isSidechain
    ) {
      compactedAt = Date.parse(row.timestamp)
      compactTrigger = row.compactMetadata?.trigger
      messages.push({ role: 'compaction', text: '', timestampMs: compactedAt || null })
      contextTokens = null
    }
    if (
      row.type === 'attachment' &&
      row.attachment?.type === 'queued_command' &&
      row.attachment.commandMode === 'prompt' &&
      row.attachment.origin?.kind === 'human' &&
      typeof row.attachment.prompt === 'string' &&
      !row.isSidechain &&
      row.cwd === cwd &&
      row.sessionId === id
    ) {
      messages.push({
        role: 'user',
        text: row.attachment.prompt,
        sentMidTurn: true,
        timestampMs: Date.parse(row.timestamp) || null,
      })
      continue
    }
    if (
      row.type === 'system' &&
      row.subtype === 'local_command' &&
      row.commandRun?.command === 'compact' &&
      row.sessionId === id &&
      !row.isSidechain &&
      row.content === '<local-command-stdout>Not enough messages to compact.</local-command-stdout>'
    ) {
      const last = messages.at(-1)
      if (last?.role === 'user' && /^\/compact(?:\s|$)/.test(last.text)) {
        last.turnEndStatus = 'failed'
        last.failureReason = 'メッセージが少ないため圧縮できません'
      }
    }
    const role = row.type
    if (
      (role !== 'user' && role !== 'assistant') ||
      row.isMeta ||
      row.isCompactSummary ||
      row.isSidechain ||
      row.cwd !== cwd ||
      row.sessionId !== id ||
      row.message?.role !== role
    )
      continue
    if (role === 'assistant' && /^claude-[a-z0-9.-]+$/.test(row.message.model))
      modelId = row.message.model
    const usage = role === 'assistant' ? row.message.usage : null
    if (usage)
      contextTokens =
        (usage.input_tokens ?? 0) +
        (usage.cache_creation_input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0)
    const body = row.message.content
    const timestampMs = Date.parse(row.timestamp) || null
    if (role === 'user' && isClearCommandOpeningSession(body)) continue
    if (role === 'user' && row.origin?.kind === 'task-notification' && typeof body === 'string') {
      messages.push({ role: 'notification', ...parseTaskNotification(body), timestampMs })
      continue
    }
    const shellInput = typeof body === 'string' ? userShellInput.exec(body) : null
    if (role === 'user' && shellInput) {
      messages.push({
        role: 'command',
        text: shellInput[1]!,
        ranBy: 'user',
        output: '',
        timestampMs,
      })
      continue
    }
    const shellOutput = typeof body === 'string' ? userShellOutput.exec(body) : null
    if (role === 'user' && shellOutput) {
      const last = messages.at(-1)
      if (last?.role === 'command' && last.ranBy === 'user')
        last.output = [shellOutput[1], shellOutput[2]].filter(Boolean).join('\n')
      continue
    }
    const slashCommand = typeof body === 'string' ? userSlashCommand.exec(body) : null
    if (role === 'user' && slashCommand) {
      const text = [slashCommand[1], slashCommand[2]!.trim()].filter(Boolean).join(' ')
      if (slashCommand[1] === '/compact') {
        const boundary = messages.at(-1)
        const beforeBoundary =
          boundary?.role === 'compaction' &&
          (compactTrigger === 'manual' || compactTrigger == null) &&
          (timestampMs != null && boundary.timestampMs != null
            ? timestampMs <= boundary.timestampMs
            : compactTrigger === 'manual')
        messages.splice(messages.length - Number(beforeBoundary), 0, {
          role: 'user',
          text,
          timestampMs,
        })
        continue
      }
      messages.push({
        role: 'command',
        text,
        ranBy: 'user',
        slashCommand: true,
        output: '',
        timestampMs,
      })
      continue
    }
    const slashOutput = typeof body === 'string' ? userSlashOutput.exec(body) : null
    if (role === 'user' && slashOutput) {
      const last = messages.at(-1)
      if (last?.slashCommand) last.output = Bun.stripANSI(slashOutput[1]!).trim()
      continue
    }
    const text =
      typeof body === 'string'
        ? body
        : Array.isArray(body)
          ? body
              .filter((part) => part.type === 'text')
              .map((part) => part.text)
              .join('\n')
          : ''
    if (role === 'user' && /^\[Request interrupted by user(?: for tool use)?\]$/.test(text)) {
      const last = messages.at(-1)
      if (last) last.turnEndStatus = 'interrupted'
      continue
    }
    if (text) messages.push({ role, text, timestampMs })
    if (!Array.isArray(body)) continue
    for (const part of body) {
      if (
        part.type === 'tool_use' &&
        part.name === 'Bash' &&
        typeof part.input?.command === 'string'
      ) {
        const command: Message = {
          role: 'command',
          text: part.input.command,
          ranBy: 'agent',
          ...(typeof part.input.description === 'string' && part.input.description
            ? { description: part.input.description }
            : {}),
          output: '',
          timestampMs,
        }
        agentCommands.set(part.id, command)
        messages.push(command)
      }
      const command = part.type === 'tool_result' && agentCommands.get(part.tool_use_id)
      if (command) {
        command.output = toolOutput(part.content)
        if (part.is_error) command.commandFailed = true
        const exitCode = part.is_error && /^Exit code (\d+)/.exec(command.output)?.[1]
        if (exitCode) command.exitCode = Number(exitCode)
        if (command.timestampMs != null && timestampMs != null)
          command.durationMs = timestampMs - command.timestampMs
      }
    }
  }
  return { messages, modelId, compactedAt, contextTokens, cacheExpiresAt: promptCache.expiresAt }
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
) {
  const file = Bun.file(projectDir(cwd) + '/' + id + '.jsonl')
  return (await file.exists()) && hasUnknownClaudeCommand(await file.text(), command, sinceMs)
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

export async function readClaudeHistory(id: string, cwd: string) {
  const directory = projectDir(cwd)
  if (!uuid.test(id)) throw new Error('Invalid session')
  const file = Bun.file(directory + '/' + id + '.jsonl')
  const history = parseClaudeHistory((await file.exists()) ? await file.text() : '', id, cwd)
  const usage = await Bun.file(contextDir + '/' + id + '.json')
    .json()
    .catch(() => null)
  const context =
    usage?.at > history.compactedAt
      ? contextUsage(usage.tokens, usage.window, usage.compactAt)
      : null
  return { ...history, context }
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
  }
}

const knownSummaries = new Map<string, { mtimeMs: number; summary: ThreadSummary | null }>()

async function readThreadSummary(path: string, mtimeMs: number, id: string, cwd: string) {
  const key = cwd + ':' + path
  const known = knownSummaries.get(key)
  if (known?.mtimeMs === mtimeMs) return known.summary
  const summary = summarizeThread(await Bun.file(path).text(), id, cwd)
  knownSummaries.set(key, { mtimeMs, summary })
  return summary
}

export async function listThreadsIn(directory: string, cwd: string) {
  const names = await readdir(directory).catch((error) => {
    if (error.code === 'ENOENT') return [] as string[]
    throw error
  })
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

const knownCacheExpiries = new Map<string, { mtimeMs: number; expiresAt: number | null }>()

export async function claudeCacheExpiry(id: string, cwd: string) {
  const path = projectDir(cwd) + '/' + id + '.jsonl'
  const mtimeMs = await stat(path).then(
    (file) => file.mtimeMs,
    () => null,
  )
  if (mtimeMs === null) return null
  const known = knownCacheExpiries.get(path)
  if (known?.mtimeMs === mtimeMs) return known.expiresAt
  const promptCache = promptCacheTracker(id)
  for (const row of completeRecords(await Bun.file(path).text())) promptCache.read(row)
  knownCacheExpiries.set(path, { mtimeMs, expiresAt: promptCache.expiresAt })
  return promptCache.expiresAt
}

export function listClaudeThreads(cwd: string) {
  return listThreadsIn(projectDir(cwd), cwd)
}
