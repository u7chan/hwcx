import { useEffect, useState } from 'hono/jsx/dom'

export function CoreStatus() {
  const [status, setStatus] = useState('確認中…')

  useEffect(() => {
    fetch('/api/core')
      .then((response) => response.json())
      .then((data) => setStatus(data.error ?? `${data.name} (v${data.version})`))
      .catch(() => setStatus('BFF に接続できません'))
  }, [])

  return <p>herdr-core · {status}</p>
}
