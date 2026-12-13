import '@xterm/xterm/css/xterm.css'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { useEffect, useRef } from 'hono/jsx'

export function TerminalView() {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = host.current!
    const terminal = new Terminal({ fontSize: 14, cursorBlink: true })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(element)
    const url = new URL('/api/terminal', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url)
    socket.binaryType = 'arraybuffer'
    const resize = () => {
      fit.fit()
      if (socket.readyState === WebSocket.OPEN) socket.send(`${terminal.cols},${terminal.rows}`)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    socket.onopen = resize
    socket.onmessage = (event) => terminal.write(new Uint8Array(event.data))
    socket.onclose = () => terminal.writeln('\r\n接続終了。GUIからTUIに切り替えると再接続します。')
    const encoder = new TextEncoder()
    terminal.onData((data) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(encoder.encode(data))
    })
    terminal.focus()
    return () => {
      observer.disconnect()
      socket.onopen = socket.onmessage = socket.onclose = null
      socket.close()
      terminal.dispose()
    }
  }, [])

  return <div class="terminal-host" ref={host} />
}
