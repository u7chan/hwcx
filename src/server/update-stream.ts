import type { ServerWebSocket } from 'bun'

export class UpdateStream {
  private reader?: ReadableStreamDefaultReader<string>

  constructor(private response: Response) {}

  async forward(ws: ServerWebSocket<unknown>) {
    if (!this.response.ok || !this.response.body) return ws.close(1008, 'Refused')
    this.reader = this.response.body.pipeThrough(new TextDecoderStream()).getReader()
    while (true) {
      const { done, value } = await this.reader.read()
      if (done) return ws.close()
      if (value.startsWith('data: ')) ws.sendText(value.slice('data: '.length).trim())
      else ws.ping()
    }
  }

  close() {
    this.reader?.cancel().catch(() => {})
  }
}
