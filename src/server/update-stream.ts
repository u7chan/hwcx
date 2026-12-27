import type { ServerWebSocket } from 'bun'
import { readEventData } from './event-stream'

export class UpdateStream {
  private reader?: ReadableStreamDefaultReader<Uint8Array>

  constructor(private response: Response) {}

  async forward(ws: ServerWebSocket<unknown>) {
    if (!this.response.ok || !this.response.body) return ws.close(1008, 'Refused')
    this.reader = this.response.body.getReader()
    for await (const data of readEventData(this.reader)) {
      if (data) ws.sendText(data)
      else ws.ping()
    }
    ws.close()
  }

  close() {
    this.reader?.cancel().catch(() => {})
  }
}
