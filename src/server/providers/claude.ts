import { contextUsage } from '../conversation/context'
import { homedir } from 'node:os'
import { readdir } from 'node:fs/promises'
import type { Message } from '../conversation/history'
import { sandbox } from '../projects/sample-projects'

export const contextDir = homedir() + '/.local/share/hwcx/claude-context'
const root = process.env.CLAUDE_CONFIG_DIR || homedir() + '/.claude'
const projectDir = (cwd: string) => root + '/projects/' + cwd.replace(/[^a-zA-Z0-9]/g, '-')
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

export async function claudeSession(pid: number, cwd = sandbox) {
  const file = Bun.file(root + '/sessions/' + pid + '.json')
  if (!(await file.exists())) return
  const data = await file.json()
  if (data.pid === pid && data.cwd === cwd && uuid.test(data.sessionId))
    return String(data.sessionId)
}

export function parseClaudeHistory(content: string, id: string, cwd = sandbox) {
  const messages: Message[] = []
  let compactedAt = 0
  let modelId: string | null = null
  for (const line of content.split('\n')) {
    if (!line) continue
    let row
    try {
      row = JSON.parse(line)
    } catch {
      // A notification can arrive while the last record is being written.
      continue
    }
    if (
      row.type === 'system' &&
      row.subtype === 'compact_boundary' &&
      row.sessionId === id &&
      !row.isSidechain
    )
      compactedAt = Date.parse(row.timestamp)
    const role = row.type
    if (
      (role !== 'user' && role !== 'assistant') ||
      row.isMeta ||
      row.isSidechain ||
      row.cwd !== cwd ||
      row.sessionId !== id ||
      row.message?.role !== role
    )
      continue
    if (role === 'assistant' && /^claude-[a-z0-9.-]+$/.test(row.message.model))
      modelId = row.message.model
    const body = row.message.content
    // Claude records /clear as the first user row of the new session.
    if (
      role === 'user' &&
      typeof body === 'string' &&
      body.startsWith('<command-name>/clear</command-name>')
    )
      continue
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
      if (last) last.turnStatus = 'interrupted'
      continue
    }
    if (text) messages.push({ role, text, timestampMs: Date.parse(row.timestamp) || null })
  }
  return { messages, modelId, compactedAt }
}

export async function readClaudeHistory(id: string, cwd = sandbox) {
  const directory = projectDir(cwd)
  if (!uuid.test(id)) throw new Error('Invalid session')
  const file = Bun.file(directory + '/' + id + '.jsonl')
  const history = parseClaudeHistory((await file.exists()) ? await file.text() : '', id, cwd)
  const usage = await Bun.file(contextDir + '/' + id + '.json')
    .json()
    .catch(() => null)
  const context = usage?.at > history.compactedAt ? contextUsage(usage.tokens, usage.window) : null
  return { ...history, context }
}

export async function listClaudeThreads(cwd = sandbox) {
  const directory = projectDir(cwd)
  const files = await readdir(directory).catch((error) => {
    if (error.code === 'ENOENT') return [] as string[]
    throw error
  })
  const threads = []
  for (const file of files) {
    const id = file.slice(0, -6)
    if (!file.endsWith('.jsonl') || !uuid.test(id)) continue
    const { messages } = parseClaudeHistory(await Bun.file(directory + '/' + file).text(), id, cwd)
    const first = messages.find((message) => message.role === 'user')
    if (first)
      threads.push({
        id,
        title: first.text.slice(0, 160),
        updatedAt: (messages.at(-1)?.timestampMs ?? 0) / 1000,
      })
  }
  return threads.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20)
}
