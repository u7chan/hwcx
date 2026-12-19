export type SendApproval = { id: string; from: string; to: string; project: string; text: string }

export const agentIdPattern = /\bhwcx_[a-f0-9]{6}\b/

export function shortAgentId(id: string) {
  return id.slice(0, 6)
}

export function publicAgentId(id: string) {
  return 'hwcx_' + shortAgentId(id)
}

export type Exchange = {
  kind: 'request' | 'response' | 'notify'
  peer: string
  direction: 'from' | 'to'
  id?: string
  paired?: boolean
}
