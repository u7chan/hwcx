import { reloadIfRevisionChanged } from './core/revision-store'

const reconnectDelayMs = 1000
const refusedCode = 1008

export function openUpdateStream<Update>(
  path: string,
  onUpdate: (update: Update) => void,
  onRefused: () => void,
) {
  const url = new URL(path, location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  let socket: WebSocket
  let reconnectTimer: number | undefined
  function connect() {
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
