import { useEffect, useState } from 'hono/jsx/dom'
import { api } from './api'

export function CoreStatus() {
  const [status, setStatus] = useState('確認中…')

  useEffect(() => {
    async function load() {
      const response = await api.core.$get()
      const data = await response.json()
      setStatus('error' in data ? data.error : `${data.name} (v${data.version})`)
    }
    load().catch(() => setStatus('BFF に接続できません'))
  }, [])

  return <p><small>herdr-core · {status}</small></p>
}
