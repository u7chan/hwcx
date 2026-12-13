import { render } from 'hono/jsx/dom'
import { CoreStatus } from './core-status'
import { Projects } from './projects'

function App() {
  return (
    <>
      <h1>orc</h1>
      <CoreStatus />
      <Projects />
    </>
  )
}

render(<App />, document.getElementById('root')!)
