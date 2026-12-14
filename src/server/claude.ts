import { homedir } from 'node:os'
import { readdir } from 'node:fs/promises'
import type { Message } from './history'
import { sandbox } from './sample-projects'

const root = process.env.CLAUDE_CONFIG_DIR || homedir() + '/.claude'
const directory = root + '/projects/' + sandbox.replace(/[^a-zA-Z0-9]/g, '-')
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

export async function claudeSession(pid: number) {
  const file = Bun.file(root + '/sessions/' + pid + '.json')
  if (!(await file.exists())) return
  const data = await file.json()
  if (data.pid === pid && data.cwd === sandbox && uuid.test(data.sessionId))
    return String(data.sessionId)
}

export function parseClaudeHistory(content: string, id: string) {
  const messages: Message[] = []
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
    const role = row.type
    if (
      (role !== 'user' && role !== 'assistant') ||
      row.isMeta ||
      row.isSidechain ||
      row.cwd !== sandbox ||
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
  return { messages, modelId }
}

export async function readClaudeHistory(id: string) {
  if (!uuid.test(id)) throw new Error('Invalid session')
  const file = Bun.file(directory + '/' + id + '.jsonl')
  return (await file.exists())
    ? parseClaudeHistory(await file.text(), id)
    : { messages: [], modelId: null }
}

export async function listClaudeThreads() {
  const files = await readdir(directory).catch((error) => {
    if (error.code === 'ENOENT') return [] as string[]
    throw error
  })
  const threads = []
  for (const file of files) {
    const id = file.slice(0, -6)
    if (!file.endsWith('.jsonl') || !uuid.test(id)) continue
    const { messages } = await readClaudeHistory(id)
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
