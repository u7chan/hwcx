export type SendApproval = { id: string; from: string; to: string; project: string; text: string }

export function shortAgentId(id: string, agents: readonly { id: string }[]) {
  if (!/^[a-f0-9]{24}$/.test(id)) return id
  let length = 6
  while (
    length < id.length &&
    agents.some((agent) => agent.id !== id && agent.id.startsWith(id.slice(0, length)))
  )
    length += 2
  return id.slice(0, length)
}

export type Exchange = {
  kind: 'request' | 'response' | 'notify'
  peer: string
  direction: 'from' | 'to'
  id?: string
  paired?: boolean
}

export function parseAgentMessage(text: string) {
  const match = /^\[hwcx agent ([a-f0-9]{24})\]\r?\n/.exec(text)
  if (match && text.slice(match[0].length).trim())
    return { sender: match[1], body: text.slice(match[0].length) }
}
