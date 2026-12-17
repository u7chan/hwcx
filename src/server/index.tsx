import { createServer } from './app'
import { authDir } from './auth/credentials'
import { startedRevision } from './self-restart/revision'

const server = Bun.serve(createServer(authDir))
console.log(`hwcx ready: ${server.url} (${startedRevision})`)
