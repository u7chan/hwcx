import { render, useEffect, useState } from 'hono/jsx/dom'

function App() {
  const [status, setStatus] = useState('確認中…')

  useEffect(() => {
    fetch('/api/core')
      .then((response) => response.json())
      .then((data) => setStatus(data.error ?? `${data.name} (v${data.version})`))
      .catch(() => setStatus('BFF に接続できません'))
  }, [])

  return <><h1>orc</h1><p>herdr-core · {status}</p></>
}

render(<App />, document.getElementById('root')!)
