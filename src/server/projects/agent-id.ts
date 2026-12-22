const terminalPrefix = 'hwcx-'

export function isGeneratedAgentId(id: string) {
  return /^[a-f0-9]{24}$/.test(id)
}

export function terminalName(agentId: string) {
  return terminalPrefix + agentId
}

export function agentIdOfTerminal(name: string) {
  return name.slice(terminalPrefix.length)
}
