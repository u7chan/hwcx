import { sandbox } from './sample-projects'

type Page<T> = { data: T[]; nextCursor: string | null }
type Thread = { id: string; cwd: string }
type Turn = {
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
  role: 'user' | 'assistant'
  text: string
  timestampMs: number | null
  durationMs?: number
}

function unixMs(seconds: number | null) {
  return seconds == null ? null : seconds * 1000
}

function messages(turn: Turn) {
  const result: Message[] = []
  for (const item of turn.items) {
    if (item.type === 'userMessage') {
      const text = item.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('')
      if (text)
        result.push({ role: 'user', text, timestampMs: item.startedAtMs ?? unixMs(turn.startedAt) })
    } else if (item.type === 'agentMessage' && item.phase === 'final_answer') {
      result.push({
        role: 'assistant',
        text: item.text,
        timestampMs: unixMs(turn.completedAt) ?? item.completedAtMs ?? null,
        durationMs: turn.durationMs ?? undefined,
      })
    }
  }
  return result
}

export async function readHistory(threadPrefix?: string): Promise<Message[] | null> {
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
    await call('initialize', { clientInfo: { name: 'orc', version: '0.1.0' } })
    proc.stdin.write('{"method":"initialized","params":{}}\n')
    let thread: Thread | undefined
    let next: string | null = null
    do {
      const page: Page<Thread> = await call('thread/list', {
        cwd: sandbox,
        sourceKinds: ['cli'],
        limit: 100,
        cursor: next,
      })
      for (const candidate of page.data) {
        if (candidate.cwd !== sandbox || !candidate.id.startsWith(threadPrefix ?? '')) continue
        if (thread) return null
        thread = candidate
      }
      next = page.nextCursor
    } while (next)
    // A fresh /new thread isn't persisted until its first message.
    if (!thread) return []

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
    return turns.reverse().flatMap(messages)
  } finally {
    proc.stdin.end()
    proc.kill()
  }
}
