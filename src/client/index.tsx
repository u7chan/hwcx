import './global.css'
import { render } from 'hono/jsx/dom'
import { CoreStatus } from './core-status'
import { Projects } from './projects'
import { loadCoreStatus } from './core-store'
import { loadProjects } from './projects-store'

function App() {
  return (
    <>
      <h1>
        <small>orc</small>
      </h1>
      <CoreStatus />
      <Projects />
    </>
  )
}

render(<App />, document.getElementById('root')!)

void loadCoreStatus()
void loadProjects()
