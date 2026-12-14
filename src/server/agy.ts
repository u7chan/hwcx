import { readdir, readlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { Message } from './history'
import { sandbox } from './sample-projects'

const root = homedir() + '/.gemini/antigravity-cli'
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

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

export async function agySession(pid: number) {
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
  const history = Bun.file(root + '/history.jsonl')
  if (!(await history.exists())) return
  for (const row of records(await history.text())) {
    if (row?.conversationId === id && row.workspace === sandbox) return id
  }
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

export async function readAgyHistory(id: string) {
  if (!uuid.test(id)) throw new Error('Invalid session')
  const file = Bun.file(root + '/brain/' + id + '/.system_generated/logs/transcript.jsonl')
  return (await file.exists()) ? parseAgyMessages(await file.text()) : []
}
