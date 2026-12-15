import '@xterm/xterm/css/xterm.css'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { useEffect, useRef, useState } from 'hono/jsx'
import { StrokeIcon } from './stroke-icon'

const nerdFont = '"JetBrainsMono Nerd Font Mono"'

const keySequences = { Esc: '\x1b', '↑': '\x1b[A', '↓': '\x1b[B', Enter: '\r' }

const clipboardIconPath =
  'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2 M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z'

function isCtrlV(event: KeyboardEvent) {
  return event.ctrlKey && event.key.toLowerCase() === 'v'
}

function tryWebglRenderer(terminal: Terminal) {
  try {
    const webgl = new WebglAddon()
    webgl.onContextLoss(() => webgl.dispose())
    terminal.loadAddon(webgl)
  } catch {}
}

function scrollByRows(terminal: Terminal, rows: number, { clientX, clientY }: Touch) {
  const appHandlesScroll =
    terminal.modes.mouseTrackingMode !== 'none' || terminal.buffer.active.type === 'alternate'
  if (!appHandlesScroll) return terminal.scrollLines(rows)
  for (let sent = 0; sent < Math.abs(rows); sent++)
    terminal.element!.dispatchEvent(
      new WheelEvent('wheel', {
        deltaMode: WheelEvent.DOM_DELTA_LINE,
        deltaY: Math.sign(rows),
        clientX,
        clientY,
        cancelable: true,
      }),
    )
}

function scrollWithFinger(terminal: Terminal, element: HTMLElement) {
  let scrolledToY = 0
  element.addEventListener(
    'touchstart',
    (event) => {
      scrolledToY = event.touches[0]!.clientY
    },
    { passive: true },
  )
  element.addEventListener(
    'touchmove',
    (event) => {
      const touch = event.touches[0]!
      if (event.touches.length > 1) {
        scrolledToY = touch.clientY
        return
      }
      const rowHeight = element.querySelector('.xterm-screen')!.clientHeight / terminal.rows
      const rows = Math.trunc((scrolledToY - touch.clientY) / rowHeight)
      if (!rows) return
      scrolledToY -= rows * rowHeight
      scrollByRows(terminal, rows, touch)
    },
    { passive: true },
  )
}

function whenNerdFontLoaded(apply: () => void) {
  void document.fonts.load('14px ' + nerdFont).then(
    (faces) => {
      if (faces.length) apply()
    },
    () => {},
  )
}

export function TerminalView({ agentId }: { agentId: string }) {
  const host = useRef<HTMLDivElement>(null)
  const pasteField = useRef<HTMLTextAreaElement>(null)
  const [pasting, setPasting] = useState(false)

  const term = useRef<Terminal | null>(null)
  useEffect(() => {
    const element = host.current!
    const terminal = new Terminal({ fontSize: 14, cursorBlink: true })
    term.current = terminal
    terminal.attachCustomKeyEventHandler((event) => !isCtrlV(event))
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(element)
    tryWebglRenderer(terminal)
    scrollWithFinger(terminal, element)
    const url = new URL('/api/terminal', location.href)
    url.searchParams.set('agentId', agentId)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url)
    socket.binaryType = 'arraybuffer'
    const resize = () => {
      fit.fit()
      if (socket.readyState === WebSocket.OPEN) socket.send(`${terminal.cols},${terminal.rows}`)
    }
    whenNerdFontLoaded(() => {
      if (term.current !== terminal) return
      terminal.options.fontFamily = nerdFont + ', monospace'
      resize()
    })
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    socket.onopen = resize
    socket.onmessage = (event) => terminal.write(new Uint8Array(event.data))
    socket.onclose = () => terminal.writeln('\r\n接続終了。TUIを開き直すと再接続します。')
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
      {pasting && (
        <form
          class="terminal-paste"
          onSubmit={(event: Event) => {
            event.preventDefault()
            const text = pasteField.current!.value
            if (text) term.current?.paste(text)
            setPasting(false)
          }}
        >
          <textarea ref={pasteField} rows={2} placeholder="長押しして貼り付け" />
          <button type="submit">
            <StrokeIcon size={24} strokeWidth={2.4} path="M12 21V3m-7 7 7-7 7 7" />
          </button>
        </form>
      )}
      <div class="terminal-keys">
        {Object.entries(keySequences).map(([label, key]) => (
          <button type="button" key={label} onClick={() => term.current?.input(key)}>
            {label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={pasting ? 'true' : 'false'}
          onClick={() => setPasting(!pasting)}
        >
          <StrokeIcon path={clipboardIconPath} size={18} />
        </button>
      </div>
    </>
  )
}
