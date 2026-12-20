import type { Target } from '../projects/agents'
import type { Session } from '../auth/auth'
import type { ServerWebSocket } from 'bun'
import { UpdateStream } from '../update-stream'
import { NotInstalledError } from './installation'
import { connect, openTerminal } from './terminal'

const DATA = 0,
  CREDIT = 1,
  CLOSE = 2,
  RESIZE = 3

const maxTimerDelayMs = 2_147_483_647

export type SocketData = TerminalSession | UpdateStream

export class TerminalSession {
  constructor(
    readonly session: Session,
    readonly agent: Target,
    readonly dir?: string,
  ) {}
  private timer?: ReturnType<typeof setTimeout>

  watchExpiry(ws: ServerWebSocket<SocketData>) {
    const remaining = this.session.expires - Date.now()
    if (this.session.revoked || remaining <= 0) {
      ws.close(1008, 'Session expired')
      return
    }
    this.timer = setTimeout(() => this.watchExpiry(ws), Math.min(remaining, maxTimerDelayMs))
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

  acceptKeysOrSize(message: string | Buffer) {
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

  async attach(ws: ServerWebSocket<SocketData>) {
    const terminal = await openTerminal(this.agent, undefined, this.dir)
    if (ws.readyState !== 1) return
    const proc = connect({ framed: true })
    this.proc = proc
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
  sockets: Set<ServerWebSocket<SocketData>>,
): Bun.WebSocketHandler<SocketData> {
  return {
    idleTimeout: 0,
    maxPayloadLength: 1024 * 1024,
    closeOnBackpressureLimit: true,
    open(ws) {
      if (ws.data instanceof UpdateStream) {
        void ws.data.forward(ws).catch(() => ws.close(1011))
        return
      }
      sockets.add(ws)
      ws.data.watchExpiry(ws)
      if (ws.readyState !== 1) return
      void ws.data
        .attach(ws)
        .catch((error) =>
          ws.close(1011, error instanceof NotInstalledError ? error.message : undefined),
        )
    },
    message(ws, message) {
      if (ws.data instanceof UpdateStream) return
      if (ws.data.session.revoked || ws.data.session.expires <= Date.now())
        return ws.close(1008, 'Session expired')
      ws.data.acceptKeysOrSize(message)
    },
    close(ws) {
      sockets.delete(ws)
      ws.data.close()
    },
  }
}
