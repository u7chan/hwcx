export function isolatedDir(dir: string, id: string) {
  return dir + '/isolated/' + id
}

export function isolatedClaudeHome(agentDir: string) {
  const dir = agentDir + '/home/.claude'
  return { dir, contextDir: dir + '/hwcx-context' }
}
