import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { useEffect, useRef, useState } from 'hono/jsx'
import { StrokeIcon } from './stroke-icon'
import '@xterm/xterm/css/xterm.css'
import './terminal.css'

const nerdFont = '"JetBrainsMono Nerd Font Mono"'

const keySequences = {
  Esc: '\x1b',
  '←': '\x1b[D',
  '↑': '\x1b[A',
  '↓': '\x1b[B',
  '→': '\x1b[C',
  Enter: '\r',
}

const editingKeys = { '/model': '/model', '⌫': '\x7f' }

const clipboardIconPath =
  'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2 M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z'

const copyIconPath =
  'M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2Z M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2'

function tryWebglRenderer(terminal: Terminal) {
  try {
    const webgl = new WebglAddon()
    webgl.onContextLoss(() => webgl.dispose())
    terminal.loadAddon(webgl)
  } catch {}
}

function selectOnDrag(terminal: Terminal, element: HTMLElement) {
  let start: MouseEvent | undefined

  function deferPress(event: MouseEvent) {
    if (
      !event.isTrusted ||
      event.button !== 0 ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return
    if (terminal.modes.mouseTrackingMode === 'none') return
    event.preventDefault()
    event.stopPropagation()
    terminal.focus()
    start = event
  }

  function preserveSelection(event: MouseEvent) {
    if (!event.buttons && terminal.modes.mouseTrackingMode === 'any' && terminal.hasSelection())
      event.stopPropagation()
  }

  function forwardPress(event: MouseEvent) {
    if (!start) return
    const drag = event.type === 'mousemove'
    if (drag && !(event.buttons & 1)) {
      start = undefined
      return
    }
    if (drag && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 3) return
    const press = start
    start = undefined
    terminal.element!.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        clientX: press.clientX,
        clientY: press.clientY,
        buttons: 1,
        detail: press.detail,
        shiftKey: drag,
        altKey: drag && navigator.platform.includes('Mac'),
      }),
    )
  }

  element.addEventListener('mousemove', preserveSelection, true)
  element.addEventListener('mousedown', deferPress, true)
  document.addEventListener('mousemove', forwardPress, true)
  document.addEventListener('mouseup', forwardPress, true)
  return () => {
    element.removeEventListener('mousemove', preserveSelection, true)
    element.removeEventListener('mousedown', deferPress, true)
    document.removeEventListener('mousemove', forwardPress, true)
    document.removeEventListener('mouseup', forwardPress, true)
  }
}

function visibleText(terminal: Terminal) {
  const buffer = terminal.buffer.active
  let text = ''
  for (let row = buffer.viewportY; row < buffer.viewportY + terminal.rows; row++) {
    const line = buffer.getLine(row)
    if (!line) break
    const continuesOnNextRow = buffer.getLine(row + 1)?.isWrapped ?? false
    if (row > buffer.viewportY && !line.isWrapped) text += '\n'
    text += line.translateToString(!continuesOnNextRow)
  }
  return text.trimEnd()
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

const coastSpeedKeptPerMs = 0.998
const minCoastSpeed = 0.15
const maxCoastSpeed = 4
const longestPauseBeforeCoastMs = 100

function scrollWithFinger(terminal: Terminal, element: HTMLElement) {
  let finger: Touch
  let movedAt = 0
  let pixelsPerMs = 0
  let unscrolledPixels = 0
  let coastFrame = 0

  function scrollByPixels(pixels: number) {
    unscrolledPixels += pixels
    const rowHeight = element.querySelector('.xterm-screen')!.clientHeight / terminal.rows
    const rows = Math.trunc(unscrolledPixels / rowHeight)
    if (!rows) return
    unscrolledPixels -= rows * rowHeight
    scrollByRows(terminal, rows, finger)
  }
  function coast(previousFrameAt: number) {
    coastFrame = requestAnimationFrame((now) => {
      const elapsed = Math.max(0, now - previousFrameAt)
      scrollByPixels(pixelsPerMs * elapsed)
      pixelsPerMs *= coastSpeedKeptPerMs ** elapsed
      if (Math.abs(pixelsPerMs) > minCoastSpeed) coast(now)
      else pixelsPerMs = 0
    })
  }
  function stopAtFinger(event: TouchEvent) {
    cancelAnimationFrame(coastFrame)
    finger = event.touches[0] ?? finger
    movedAt = event.timeStamp
    pixelsPerMs = 0
    unscrolledPixels = 0
  }

  element.addEventListener(
    'touchstart',
    (event) => {
      const tapOnlyStopsCoasting = event.touches.length === 1 && pixelsPerMs !== 0
      if (tapOnlyStopsCoasting) event.preventDefault()
      stopAtFinger(event)
    },
    { passive: false },
  )
  element.addEventListener(
    'touchmove',
    (event) => {
      if (event.touches.length > 1) return stopAtFinger(event)
      const moved = finger.clientY - event.touches[0]!.clientY
      const elapsed = Math.max(1, event.timeStamp - movedAt)
      pixelsPerMs = 0.3 * pixelsPerMs + 0.7 * (moved / elapsed)
      finger = event.touches[0]!
      movedAt = event.timeStamp
      scrollByPixels(moved)
    },
    { passive: true },
  )
  element.addEventListener('touchend', (event) => {
    if (event.touches.length || event.timeStamp - movedAt > longestPauseBeforeCoastMs)
      return stopAtFinger(event)
    pixelsPerMs = Math.max(-maxCoastSpeed, Math.min(maxCoastSpeed, pixelsPerMs))
    coast(performance.now())
  })
  element.addEventListener('touchcancel', stopAtFinger)
  return () => cancelAnimationFrame(coastFrame)
}

function whenNerdFontLoaded(apply: () => void) {
  void document.fonts.load('14px ' + nerdFont).then(
    (faces) => {
      if (faces.length) apply()
    },
    () => {},
  )
}

const failedToOpenCode = 1011
const focusReports = ['\x1b[I', '\x1b[O']

export function TerminalView({ agentId }: { agentId: string }) {
  const host = useRef<HTMLDivElement>(null)
  const pasteField = useRef<HTMLTextAreaElement>(null)
  const [pasting, setPasting] = useState(false)
  const [screenText, setScreenText] = useState<string | null>(null)

  const term = useRef<Terminal | null>(null)
  useEffect(() => {
    const element = host.current!
    const terminal = new Terminal({
      fontSize: 14,
      cursorBlink: true,
      macOptionClickForcesSelection: true,
    })
    term.current = terminal
    terminal.attachCustomKeyEventHandler((event) => {
      if (!event.ctrlKey) return true
      const key = event.key.toLowerCase()
      return key !== 'v' && !(key === 'c' && terminal.hasSelection())
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(element)
    tryWebglRenderer(terminal)
    const stopSelection = selectOnDrag(terminal, element)
    const stopCoasting = scrollWithFinger(terminal, element)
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
    socket.onclose = ({ code, reason }) =>
      terminal.writeln(
        '\r\n' +
          (code === failedToOpenCode && reason
            ? reason.replace('\n', '\r\n')
            : '接続終了。TUIを開き直すと再接続します'),
      )
    const encoder = new TextEncoder()
    terminal.onData((data) => {
      if (focusReports.includes(data)) return
      if (socket.readyState === WebSocket.OPEN) socket.send(encoder.encode(data))
    })
    terminal.focus()
    return () => {
      stopSelection()
      stopCoasting()
      observer.disconnect()
      socket.onopen = socket.onmessage = socket.onclose = null
      socket.close()
      term.current = null
      terminal.dispose()
    }
  }, [])

  return (
    <>
      <div class="terminal-frame">
        <div class="terminal-host" ref={host} />
        {screenText !== null && <pre class="terminal-text">{screenText}</pre>}
      </div>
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
        <div>
          {Object.entries(keySequences).map(([label, key]) => (
            <button type="button" key={label} onClick={() => term.current?.input(key)}>
              {label}
            </button>
          ))}
        </div>
        <div>
          {Object.entries(editingKeys).map(([label, key]) => (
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
          <button
            type="button"
            aria-pressed={screenText !== null ? 'true' : 'false'}
            onClick={() => setScreenText(screenText !== null ? null : visibleText(term.current!))}
          >
            <StrokeIcon path={copyIconPath} size={18} />
          </button>
        </div>
      </div>
    </>
  )
}
