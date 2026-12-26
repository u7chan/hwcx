import { existsSync, readFileSync } from 'node:fs'
import { agyHome } from '../providers/cli-homes'

const loginFiles = ['antigravity-oauth-token-unified', 'antigravity-oauth-token-unified-session']

export function isAgyLoggedIn(home = agyHome) {
  return loginFiles.every((name) => existsSync(home + '/' + name))
}

export function readAgyLogin(home = agyHome) {
  return loginFiles.map((name) => ({ name, content: readFileSync(home + '/' + name, 'utf8') }))
}
