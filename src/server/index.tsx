import { createServer } from './app'
import { readAppSettings } from './app-settings/app-settings'
import { authDir } from './auth/credentials'
import { runInBackground } from './background'
import { HistoryEvents } from './conversation/events'
import { saveAccessLogs } from './isolation/access-log'
import { folderEvents, restoreRelays } from './isolation/relays'
import { expireUsageLogs } from './isolation/usage-log'
import { restoreAgentsOnStartup } from './projects/startup'
import { saveClaudeCompactionWindow } from './providers/claude-settings'
import { startedRevision } from './self-restart/revision'

const events = new HistoryEvents()
folderEvents.addEventListener('named', () => events.changed())
const server = Bun.serve(createServer(authDir, events))
console.log(`hwcx ready: ${server.url} (${startedRevision})`)

expireUsageLogs(authDir)
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const)
  process.once(signal, () => {
    saveAccessLogs()
    process.kill(process.pid, signal)
  })

async function applyStandardCompaction() {
  if (process.env.HWCX_SERVER !== '1') return
  try {
    await saveClaudeCompactionWindow(readAppSettings(authDir).standardCompactionWindow)
  } catch (error) {
    console.error('startup compaction', error)
  }
}

runInBackground(
  'startup',
  restoreRelays(authDir)
    .then(applyStandardCompaction)
    .then(() => restoreAgentsOnStartup(authDir, events)),
)
