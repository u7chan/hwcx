import '@xterm/xterm/css/xterm.css'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { useEffect, useRef } from 'hono/jsx'

export function TerminalView({ agentId }: { agentId: string }) {
  const host = useRef<HTMLDivElement>(null)

  const term = useRef<Terminal | null>(null)
  useEffect(() => {
    const element = host.current!
    const terminal = new Terminal({ fontSize: 14, cursorBlink: true })
    term.current = terminal
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(element)
    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => webgl.dispose())
      terminal.loadAddon(webgl)
    } catch {
      // WebGL2 が使えない場合は標準の DOM 描画を続ける。
    }
    const url = new URL('/api/terminal', location.href)
    url.searchParams.set('agentId', agentId)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url)
    socket.binaryType = 'arraybuffer'
    const resize = () => {
      fit.fit()
      if (socket.readyState === WebSocket.OPEN) socket.send(`${terminal.cols},${terminal.rows}`)
    }
    // Keep the terminal usable while the font downloads or if it fails.
    void document.fonts.load('14px "JetBrainsMono Nerd Font Mono"').then(
      (faces) => {
        if (!faces.length || term.current !== terminal) return
        terminal.options.fontFamily = '"JetBrainsMono Nerd Font Mono", monospace'
        resize()
      },
      () => {},
    )
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    socket.onopen = resize
    socket.onmessage = (event) => terminal.write(new Uint8Array(event.data))
    socket.onclose = () => terminal.writeln('\r\n接続終了。一覧から開き直すと再接続します。')
    const encoder = new TextEncoder()
    terminal.onData((data) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(encoder.encode(data))
    })
    terminal.focus()
    return () => {
      observer.disconnect()
      socket.onopen = socket.onmessage = socket.onclose = null
      socket.close()
      term.current = null
      terminal.dispose()
    }
  }, [])

  return (
    <>
      <div class="terminal-host" ref={host} />
      <div class="terminal-keys">
        {Object.entries({ Esc: '\x1b', '↑': '\x1b[A', '↓': '\x1b[B', Enter: '\r' }).map(
          ([label, key]) => (
            <button type="button" key={label} onClick={() => term.current?.input(key)}>
              {label}
            </button>
          ),
        )}
      </div>
    </>
  )
}
