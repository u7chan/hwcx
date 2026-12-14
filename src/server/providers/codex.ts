import type { Message } from '../conversation/history'
import { contextUsage } from '../conversation/context'
import { maxThreads, threadTitle } from '../conversation/threads'

type Page<T> = { data: T[]; nextCursor: string | null }
type Thread = {
  path?: string | null
  id: string
  cwd: string
  name: string | null
  preview: string
  updatedAt: number
}
type Turn = {
  status: 'completed' | 'interrupted' | 'failed' | 'inProgress'
  startedAt: number | null
  completedAt: number | null
  durationMs: number | null
  items: (
    | {
        type: 'userMessage'
        startedAtMs?: number | null
        content: { type: string; text?: string }[]
      }
    | { type: 'agentMessage'; completedAtMs?: number | null; phase: string; text: string }
  )[]
}

function unixMs(seconds: number | null) {
  return seconds == null ? null : seconds * 1000
}

export function codexMessages(turn: Turn) {
  const result: Message[] = []
  for (const item of turn.items) {
    if (item.type === 'userMessage') {
      const text = item.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('')
      if (text)
        result.push({ role: 'user', text, timestampMs: item.startedAtMs ?? unixMs(turn.startedAt) })
    } else if (
      item.type === 'agentMessage' &&
      (item.phase === 'final_answer' || turn.status === 'interrupted')
    ) {
      result.push({
        role: 'assistant',
        text: item.text,
        timestampMs: item.completedAtMs ?? unixMs(turn.completedAt),
      })
    }
  }
  const last = result.at(-1)
  if (last) {
    last.turnStatus = turn.status === 'inProgress' ? 'working' : turn.status
    if (last.role === 'assistant' && turn.durationMs != null) last.durationMs = turn.durationMs
  }
  return result
}

type Call = <T>(method: string, params: object) => Promise<T>

async function withCodex<T>(read: (call: Call) => Promise<T>) {
  const proc = Bun.spawn(['codex', 'app-server', '--stdio'], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: 15000,
  })
  const reader = proc.stdout.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let id = 0
  async function call<T>(method: string, params: object): Promise<T> {
    proc.stdin.write(JSON.stringify({ id: ++id, method, params }) + '\n')
    await proc.stdin.flush()
    while (true) {
      const end = buffer.indexOf('\n')
      if (end < 0) {
        const { value, done } = await reader.read()
        if (done) throw new Error('Codex disconnected')
        buffer += value
        continue
      }
      const reply = JSON.parse(buffer.slice(0, end))
      buffer = buffer.slice(end + 1)
      if (reply.id !== id) continue
      if (reply.error) throw new Error('Codex request failed')
      return reply.result
    }
  }

  try {
    await call('initialize', { clientInfo: { name: 'hwcx', version: '0.1.0' } })
    proc.stdin.write('{"method":"initialized","params":{}}\n')
    return await read(call)
  } finally {
    proc.stdin.end()
    proc.kill()
  }
}

const threadFilter = {
  sourceKinds: ['cli'],
  sortKey: 'updated_at',
  sortDirection: 'desc',
}

export function listCodexThreads(cwd: string) {
  return withCodex(async (call) => {
    const page = await call<Page<Thread>>('thread/list', {
      ...threadFilter,
      cwd,
      limit: maxThreads,
    })
    return page.data
      .filter((thread) => thread.cwd === cwd)
      .map((thread) => ({
        id: thread.id,
        title: threadTitle(thread.name?.trim() || thread.preview?.trim() || '無題の会話'),
        updatedAt: thread.updatedAt,
      }))
  })
}

export function codexHistoryMessages(turns: Turn[], active: boolean) {
  return turns.flatMap((turn, index) => {
    // A separate app-server can report the live CLI turn as interrupted.
    if (active && index === turns.length - 1 && turn.status === 'interrupted')
      return codexMessages({ ...turn, status: 'inProgress' })
    return codexMessages(turn)
  })
}

export function readCodexHistory(threadPrefix: string, cwd: string, active: boolean) {
  return withCodex(async (call) => {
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
        if (candidate.cwd !== cwd || !candidate.id.startsWith(threadPrefix ?? '')) continue
        if (thread) return null
        thread = candidate
      }
      next = page.nextCursor
    } while (next)
    // A fresh /new thread isn't persisted until its first message.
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
      turns.push(...page.data)
      cursor = page.nextCursor
    } while (cursor)
    return {
      messages: codexHistoryMessages(turns.reverse(), active),
      context: await readCodexContext(thread.path),
      modelId: null,
    }
  })
}

export function codexContext(content: string) {
  for (const line of content.split('\n').reverse()) {
    if (!line.includes('"token_count"') && !line.includes('"compacted"')) continue
    let row
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (row.type === 'compacted') return null
    if (row.type !== 'event_msg' || row.payload?.type !== 'token_count') continue
    const info = row.payload.info
    if (info) return contextUsage(info.last_token_usage?.total_tokens, info.model_context_window)
  }
  return undefined
}

export async function readCodexContext(path?: string | null) {
  if (!path) return null
  try {
    const file = Bun.file(path)
    // Avoid loading the entire rollout on each history refresh.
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
    return null
  } catch {
    return null
  }
}
// Codex may shorten the UUID in the terminal title.
export function threadPrefix(title: string) {
  return /^([0-9a-f-]{18,36})(?:\.\.\.)?$/.exec(title)?.[1]
}
