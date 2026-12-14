import type { HistoryEvents } from './events'
import type { Session } from './auth'
import type { ServerWebSocket } from 'bun'
import type { Target } from './agents'

import { agySession, agyOptions, agyContext } from './agy'
import { mkdir } from 'node:fs/promises'
import { claudeSession, contextDir } from './claude'

export type { Provider as Cli } from '../shared/project'
const claudeOptions = [
  '--settings',
  JSON.stringify({ env: { HWCX_CONTEXT_DIR: contextDir } }),
  '--plugin-dir',
  import.meta.dir + '/../../claude-mod',
]
const resumeFlags = { codex: 'resume', agy: '--conversation', claude: '--resume' }
export function launchCommand({ cli, model, effort }: Target) {
  if (cli === 'agy')
    return model ? ['agy', '--model', model + (effort ? '-' + effort : '')] : ['agy']
  if (cli === 'claude')
    return ['claude', ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])]
  return [
    'codex',
    '--no-daemon',
    ...(model ? ['-m', model] : []),
    ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []),
    '-c',
    'tui.terminal_title=["thread-id"]',
  ]
}

async function listTerminals() {
  const { terminals } = await Bun.$`hc ls --json --label app=hwcx`.quiet().json()
  return terminals as { name: string; address: string; status: string | null }[]
}

export async function agentStatuses(agents: Target[]) {
  const terminals = await listTerminals()
  const statuses: Record<string, string | null> = {}
  for (const { id, name } of agents) {
    statuses[id] = terminals.find((t) => t.name === name)?.status ?? null
  }
  return statuses
}

// Codex may shorten the UUID in the terminal title.
function threadPrefix(title: string) {
  return /^([0-9a-f-]{18,36})(?:\.\.\.)?$/.exec(title)?.[1]
}

// Only for reconnecting to built-in terminals started before CLI defaults were used.
const legacySettings = {
  codex: { model: 'gpt-6-luna', effort: 'medium' },
  claude: { model: 'haiku' },
  agy: { model: 'gemini-4-hydrogen', effort: 'medium' },
}

export function matchesCommand(agent: Target, args: string[]) {
  const { cli } = agent
  const options = cli === 'agy' ? agyOptions : cli === 'claude' ? claudeOptions : []
  function matches(command: string[]) {
    // Terminals launched before context support have only the base command.
    const expected = args.length === command.length ? command : [...command, ...options]
    const extra = args.slice(expected.length)
    const resume =
      extra.length === 2 && extra[0] === resumeFlags[cli] && /^[0-9a-f-]{36}$/.test(extra[1])
    return expected.every((arg, i) => args[i] === arg) && (!extra.length || resume)
  }
  return (
    matches(launchCommand(agent)) ||
    (agent.id === cli &&
      !agent.model &&
      matches(launchCommand({ ...agent, ...legacySettings[cli] })))
  )
}

export async function findTerminal(agent: Target) {
  const { cli, cwd } = agent
  const current = (await listTerminals()).find((t) => t.name === agent.name)
  if (current) {
    const info = await Bun.$`hc get --json ${current.address}`.quiet().json()
    if (info.cwd !== cwd || !matchesCommand(agent, info.argv))
      throw new Error('Unexpected terminal')
    if (cli === 'agy') {
      const threadPrefix = await agySession(info.pid, cwd)
      return {
        address: current.address,
        threadPrefix,
        context: threadPrefix ? agyContext(info.title, threadPrefix) : null,
        status: info.status?.app === 'antigravity' ? String(info.status.state) : undefined,
      }
    }
    return {
      address: current.address,
      threadPrefix:
        cli === 'claude' ? await claudeSession(info.pid, cwd) : threadPrefix(info.title),
      status:
        info.status?.app === (cli === 'claude' ? 'claude-code' : 'codex')
          ? String(info.status.state)
          : undefined,
    }
  }
}

type SendResult = 'sent' | 'working' | 'blocked' | 'unavailable' | 'changed'
const delivering = new Set<string>()

export async function stopMessage(agent: Target, expected: string) {
  const target = await findTerminal(agent)
  if (target?.status !== 'working' || target.threadPrefix !== expected) return 'changed'
  const { outcome } = await Bun.$`hc interrupt --json --timeout 5 ${target.address}`.quiet().json()
  return outcome === 'stopped' ? 'stopped' : 'unconfirmed'
}

export async function sendMessage(
  text: string,
  events: HistoryEvents,
  expected: string | undefined,
  agent: Target,
): Promise<SendResult> {
  if (delivering.has(agent.id)) return 'working'
  delivering.add(agent.id)
  try {
    return await deliver(text, events, expected, agent)
  } finally {
    delivering.delete(agent.id)
  }
}

async function deliver(
  text: string,
  events: HistoryEvents,
  expected: string | undefined,
  agent: Target,
): Promise<SendResult> {
  const { cli } = agent
  const target = await findTerminal(agent)
  if (target?.status === 'working' || target?.status === 'blocked') return target.status
  if (target?.status !== 'idle' && target?.status !== 'done') return 'unavailable'
  const switching = text === '/new' || text.startsWith('/resume ')
  if (cli !== 'codex' && !expected && !(cli === 'agy' && switching && !target.threadPrefix))
    return 'changed'
  if (expected && target.threadPrefix !== expected) return 'changed'
  const resumeId = text.startsWith('/resume ') ? text.slice('/resume '.length) : undefined
  if (resumeId && target.threadPrefix && resumeId.startsWith(target.threadPrefix)) return 'sent'
  // hc only supports idle/working as conditions. It still rejects blocked dialogs without force.
  const request = {
    jsonrpc: '2.0',
    id: 2,
    method: 'terminal.send',
    params: { terminal: target.address, text, if: target.status === 'idle' ? 'idle' : undefined },
  }
  const proc = connect()
  try {
    proc.stdin.write('{"jsonrpc":"2.0","id":1,"method":"hello","params":{}}\n')
    proc.stdin.write(JSON.stringify(request) + '\n')
    await proc.stdin.flush()
    const reply = readSendResult(proc)
    if (text !== '/clear' && !switching) return await reply
    // Slash commands don't start a model turn, so hc otherwise waits five seconds.
    if (cli !== 'codex') {
      const result = await reply
      if (result !== 'sent') return result
      const next = await findTerminal(agent)
      return next?.address === target.address &&
        next.threadPrefix &&
        (resumeId ? next.threadPrefix === resumeId : next.threadPrefix !== target.threadPrefix)
        ? 'sent'
        : 'changed'
    }
    const changed = new Promise<SendResult>((resolve) => {
      events.onTitle.set(target.address, (title) => {
        const next = threadPrefix(title)
        if (next && next !== target.threadPrefix) resolve('sent')
      })
    })
    const result = await Promise.race([changed, reply])
    if (result !== 'sent') return result
    const current = await findTerminal(agent)
    if (resumeId)
      return current?.threadPrefix &&
        current.address === target.address &&
        resumeId.startsWith(current.threadPrefix)
        ? 'sent'
        : 'changed'
    return current?.threadPrefix && current.threadPrefix !== target.threadPrefix
      ? 'sent'
      : 'unavailable'
  } finally {
    if (cli === 'codex') events.onTitle.delete(target.address)
    proc.stdin.end()
    proc.kill()
  }
}

async function readSendResult(proc: ReturnType<typeof connect>): Promise<SendResult> {
  let buffer = ''
  for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const line of lines) {
      const reply = JSON.parse(line)
      if (reply.id !== 2) continue
      if (reply.result) return 'sent'
      if (reply.error?.data?.kind === 'blocked') return 'blocked'
      if (reply.error?.data?.kind === 'status_mismatch') return 'changed'
      throw new Error('hc send failed')
    }
  }
  throw new Error('hc disconnected')
}

async function findOrStart(agent: Target) {
  const { name, cli, cwd } = agent
  let command = launchCommand(agent)
  const current = await findTerminal(agent)
  if (current) return current.address
  if (cli === 'agy') command = [...command, ...agyOptions]
  if (cli === 'claude') {
    await mkdir(contextDir, { recursive: true, mode: 0o700 })
    command = [...command, ...claudeOptions]
  }
  const result =
    await Bun.$`hc run --json --bg --no-parent --name ${name} --label app=hwcx --cwd ${cwd} -- ${command}`
      .quiet()
      .json()
  return result.address as string
}

export async function closeTerminal(agent: Target, confirmed: string) {
  await pending[agent.id]
  const terminal = await findTerminal(agent)
  if (!terminal) return {}
  const { status, address } = terminal
  if ((status === 'working' || status === 'blocked') && confirmed !== status)
    return { warning: status }
  const result = await Bun.$`hc kill --json ${address}`.quiet().json()
  if (result.state !== 'finished') throw new Error('Terminal still running')
  return {}
}

const pending: Partial<Record<string, Promise<string>>> = {}

// hc connect: channel (u32 LE), kind (u8), payload length (u32 LE), payload.
const DATA = 0,
  CREDIT = 1,
  CLOSE = 2,
  RESIZE = 3

function connect() {
  return Bun.spawn(['hc', 'connect'], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
}

export class TerminalSession {
  constructor(
    readonly session: Session,
    readonly agent: Target,
  ) {}
  private timer?: ReturnType<typeof setTimeout>

  watchExpiry(ws: ServerWebSocket<TerminalSession>) {
    const remaining = this.session.expires - Date.now()
    if (this.session.revoked || remaining <= 0) {
      ws.close(1008, 'Session expired')
      return
    }
    // A 30-day session exceeds the maximum delay of one timer.
    this.timer = setTimeout(() => this.watchExpiry(ws), Math.min(remaining, 2_147_483_647))
  }

  private proc?: ReturnType<typeof connect>
  private channel = 0
  private cols = 80
  private rows = 24

  private write(kind: number, data: Buffer) {
    if (!this.proc) return
    const header = Buffer.alloc(9)
    header.writeUInt32LE(this.channel)
    header[4] = kind
    header.writeUInt32LE(data.length, 5)
    this.proc.stdin.write(Buffer.concat([header, data]))
    this.proc.stdin.flush()
  }

  private resize() {
    const size = Buffer.alloc(4)
    size.writeUInt16LE(this.cols)
    size.writeUInt16LE(this.rows, 2)
    this.write(RESIZE, size)
  }

  // Only keyboard bytes and bounded dimensions may come from the browser.
  input(message: string | Buffer) {
    if (typeof message !== 'string') {
      if (this.channel) this.write(DATA, message)
      return
    }
    const [cols, rows] = message.split(',').map(Number)
    if (
      !Number.isInteger(cols) ||
      !Number.isInteger(rows) ||
      cols < 2 ||
      cols > 500 ||
      rows < 1 ||
      rows > 300
    )
      return
    this.cols = cols
    this.rows = rows
    if (this.channel) this.resize()
  }

  close() {
    clearTimeout(this.timer)
    this.proc?.kill()
    this.proc = undefined
  }

  async attach(ws: ServerWebSocket<TerminalSession>) {
    pending[this.agent.id] ??= findOrStart(this.agent).finally(() => {
      delete pending[this.agent.id]
    })
    const terminal = await pending[this.agent.id]
    if (ws.readyState !== 1) return
    const proc = connect()
    this.proc = proc
    proc.stdin.write('{"jsonrpc":"2.0","id":1,"method":"hello","params":{"framed":true}}\n')
    proc.stdin.flush()
    let hello = true
    let buffer: Buffer = Buffer.alloc(0)
    for await (const chunk of proc.stdout) {
      buffer = Buffer.concat([buffer, chunk])
      if (hello) {
        const end = buffer.indexOf(10)
        if (end < 0) continue
        if (!JSON.parse(buffer.toString('utf8', 0, end)).result) throw new Error('hc hello failed')
        buffer = buffer.subarray(end + 1)
        hello = false
        const params = { terminal, cols: this.cols, rows: this.rows }
        this.write(
          DATA,
          Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'terminal.attach', params })),
        )
      }
      while (buffer.length >= 9) {
        const length = buffer.readUInt32LE(5)
        if (buffer.length < 9 + length) break
        const channel = buffer.readUInt32LE()
        const kind = buffer[4]
        const data = buffer.subarray(9, 9 + length)
        buffer = buffer.subarray(9 + length)
        if (channel === 0) {
          const { result } = JSON.parse(data.toString())
          if (!result?.channel) throw new Error('hc attach failed')
          this.channel = result.channel
          this.resize()
        } else if (channel === this.channel && kind === CLOSE) {
          ws.close()
          return
        } else if (channel === this.channel && kind === DATA) {
          if (!ws.sendBinary(data)) throw new Error('Terminal disconnected')
          const credit = Buffer.alloc(4)
          credit.writeUInt32LE(length)
          this.write(CREDIT, credit)
        }
      }
    }
    ws.close(1011)
  }
}

export function websocket(
  sockets: Set<ServerWebSocket<TerminalSession>>,
): Bun.WebSocketHandler<TerminalSession> {
  return {
    idleTimeout: 0,
    maxPayloadLength: 1024 * 1024,
    closeOnBackpressureLimit: true,
    open(ws) {
      sockets.add(ws)
      ws.data.watchExpiry(ws)
      if (ws.readyState !== 1) return
      void ws.data.attach(ws).catch(() => ws.close(1011))
    },
    message(ws, message) {
      if (ws.data.session.revoked || ws.data.session.expires <= Date.now())
        return ws.close(1008, 'Session expired')
      ws.data.input(message)
    },
    close(ws) {
      sockets.delete(ws)
      ws.data.close()
    },
  }
}
