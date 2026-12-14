import { createServer } from './app'
import { authDir } from './auth/credentials'

export default createServer(authDir)
