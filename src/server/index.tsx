import { createServer } from './app'
import { authDir } from './auth/credentials'
import { HistoryEvents } from './conversation/events'
import { restoreAgentsOnStartup } from './projects/startup'
import { startedRevision } from './self-restart/revision'

const events = new HistoryEvents()
const server = Bun.serve(createServer(authDir, events))
console.log(`hwcx ready: ${server.url} (${startedRevision})`)
void restoreAgentsOnStartup(authDir, events)
