import { readCodexContext } from './context'
import { sandbox } from './sample-projects'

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

export type Message = {
  images?: string[]
  role: 'user' | 'assistant'
  text: string
  timestampMs: number | null
  durationMs?: number
  // Only the last visible message of a turn carries its status.
  turnStatus?: 'working' | 'completed' | 'interrupted' | 'failed'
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

export function listThreads(cwd = sandbox) {
  return withCodex(async (call) => {
    const page = await call<Page<Thread>>('thread/list', { ...threadFilter, cwd, limit: 20 })
    return page.data
      .filter((thread) => thread.cwd === cwd)
      .map((thread) => ({
        id: thread.id,
        title: (thread.name?.trim() || thread.preview?.trim() || '無題の会話').slice(0, 160),
        updatedAt: thread.updatedAt,
      }))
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
      if (thread) return null
      thread = candidate
    }
    next = page.nextCursor
  } while (next)
  return thread
}

export function codexResumeId(prefix: string, cwd: string) {
  return withCodex(async (call) => (await findThread(call, prefix, cwd))?.id)
}

export function readHistory(threadPrefix?: string, cwd = sandbox) {
  return withCodex(async (call) => {
    const thread = await findThread(call, threadPrefix ?? '', cwd)
    if (thread === null) return null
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
      messages: turns.reverse().flatMap(codexMessages),
      context: await readCodexContext(thread.path),
      modelId: null,
    }
  })
}
