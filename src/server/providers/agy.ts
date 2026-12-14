import { appendFile, readdir, readlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { Message } from '../conversation/history'
import { contextUsage } from '../conversation/context'
import { sandbox } from '../projects/sample-projects'

const root = homedir() + '/.gemini/antigravity-cli'
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

// agy sends the same usage data to title and statusLine. Keep the built-in model footer.
export const agyOptions = [
  '--settings',
  JSON.stringify({
    title: {
      type: 'command',
      command: `bun -e 'const {conversation_id:id,context_window:c}=await Bun.stdin.json(); console.log("agy",id,c.total_input_tokens,c.context_window_size,c.used_percentage)'`,
    },
  }),
]

export function agyContext(title: string, id: string) {
  const match = /^agy ([a-f0-9-]+) (\d+) (\d+) (\d+(?:\.\d+)?)$/.exec(title)
  if (!match || match[1] !== id) return null
  const usage = contextUsage(Number(match[2]), Number(match[3]))
  const compactPercent = Number(match[4])
  if (!usage || !Number.isFinite(compactPercent) || compactPercent > 100) return null
  return { ...usage, compactPercent }
}

function* records(content: string) {
  for (const line of content.split('\n')) {
    if (!line) continue
    try {
      yield JSON.parse(line)
    } catch {
      // The last record may still be in progress.
    }
  }
}

export async function agySession(pid: number, cwd = sandbox) {
  // agy holds the active conversation's presence lock open on Linux.
  const dir = '/proc/' + pid + '/fd'
  const prefix = root + '/presence/'
  const ids = new Set<string>()
  for (const fd of await readdir(dir)) {
    const path = await readlink(dir + '/' + fd).catch(() => '')
    if (!path.startsWith(prefix) || !path.endsWith('.lock')) continue
    const id = path.slice(prefix.length, -5)
    if (uuid.test(id)) ids.add(id)
  }
  if (ids.size !== 1) return
  const [id] = ids
  // /new holds a lock before the first prompt creates a transcript.
  if (!(await transcript(id).exists())) return id
  if ((await workspaceThreads(cwd)).some((thread) => thread.id === id)) return id
}

export function parseAgyThreads(content: string, cwd = sandbox) {
  const threads = new Map<string, { id: string; title: string; updatedAt: number }>()
  for (const row of records(content)) {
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
    const title = threads.get(id)?.title ?? row.display.trim().slice(0, 160)
    threads.set(id, { id, title, updatedAt: row.timestamp / 1000 })
  }
  return [...threads.values()].sort((a, b) => b.updatedAt - a.updatedAt)
}

async function workspaceThreads(cwd: string) {
  const history = Bun.file(root + '/history.jsonl')
  return (await history.exists()) ? parseAgyThreads(await history.text(), cwd) : []
}

export async function listAgyThreads(cwd = sandbox) {
  const threads = []
  for (const thread of await workspaceThreads(cwd)) {
    if (await transcript(thread.id).exists()) threads.push(thread)
    if (threads.length === 20) break
  }
  return threads
}

export function parseAgyMessages(content: string) {
  const messages: Message[] = []
  for (const row of records(content)) {
    if (typeof row?.content !== 'string') continue
    const timestampMs = Date.parse(row.created_at) || null
    if (row.type === 'USER_INPUT' && row.source === 'USER_EXPLICIT') {
      const text = /^<USER_REQUEST>\n([\s\S]*?)\n<\/USER_REQUEST>/.exec(row.content)?.[1]
      if (text) messages.push({ role: 'user', text, timestampMs })
    } else if (row.type === 'PLANNER_RESPONSE' && row.source === 'MODEL' && row.content) {
      messages.push({ role: 'assistant', text: row.content, timestampMs })
    }
  }
  return messages
}

function transcript(id: string) {
  if (!uuid.test(id)) throw new Error('Invalid session')
  return Bun.file(root + '/brain/' + id + '/.system_generated/logs/transcript.jsonl')
}

export async function readAgyHistory(id: string) {
  const file = transcript(id)
  return (await file.exists()) ? parseAgyMessages(await file.text()) : []
}

// A canceled tool is not necessarily an interrupted turn. Track confirmed GUI stops separately.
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
      last.turnStatus = 'interrupted'
    nextStart = start
    last = messages[i - 1]
  }
}
