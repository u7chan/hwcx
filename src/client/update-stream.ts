import { reloadIfRevisionChanged } from './core/revision-store'

const reconnectDelayMs = 1000
const refusedCode = 1008

export function openUpdateStream<Update>(
  currentPath: () => string,
  onUpdate: (update: Update) => void,
  onRefused: () => void,
) {
  let socket: WebSocket
  let reconnectTimer: number | undefined
  function connect() {
    const url = new URL(currentPath(), location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    socket = new WebSocket(url)
    socket.onopen = () => void reloadIfRevisionChanged()
    socket.onmessage = ({ data }) => onUpdate(JSON.parse(data))
    socket.onclose = ({ code }) => {
      if (code === refusedCode) onRefused()
      else reconnectTimer = window.setTimeout(connect, reconnectDelayMs)
    }
  }
  connect()
  return () => {
    window.clearTimeout(reconnectTimer)
    socket.onopen = socket.onmessage = socket.onclose = null
    socket.close()
  }
}
