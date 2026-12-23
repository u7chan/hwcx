import type { Provider } from './project'

export const delegationTriggers = ['pullRequest', 'completed'] as const

export type DelegationTrigger = (typeof delegationTriggers)[number]

export type Delegation = {
  sourceAgentId: string
  promptId: string
  message?: string
  trigger?: DelegationTrigger
}

export type DelegationReservation = {
  recipientId?: string
  id: string
  promptName: string
  icon: DelegationIconName
  agentName: string
  provider: Provider
  model?: string
  effort?: string
  trigger?: DelegationTrigger
  state?: 'currentTurn' | 'nextTurn' | 'newPullRequest' | 'sending' | 'confirming'
  failure?: string
  retryable?: boolean
}

export type DelegationResult =
  'sent' | 'sentWithoutSourceInstruction' | 'sourceSwitched' | 'expired' | 'failed'

export const delegationWaitMinutes = 10

export const delegationIcons = [
  'message',
  'search',
  'check',
  'bug',
  'pencil',
  'book',
  'branch',
  'bulb',
] as const

export type DelegationIconName = (typeof delegationIcons)[number] | 'signal'

export type DelegationPromptInput = {
  name: string
  text: string
  sourceInstruction: string
  icon: DelegationIconName
  acceptsMessage: boolean
}

export type DelegationPrompt = DelegationPromptInput & { id: string }

export const maxDelegationNameLength = 40
export const maxDelegationTextLength = 8000
export const maxSourceInstructionLength = 2000
export const maxDelegationMessageLength = 2000

export const connectionCheckPrompt: DelegationPrompt = {
  id: 'connection-check',
  name: '疎通確認',
  icon: 'signal',
  acceptsMessage: false,
  sourceInstruction: '',
  text: 'エージェント間の依頼が届くかを確かめる動作確認です。作業やファイルの変更、調査は行わないでください。「受け取りました」に続けて、あなたのプロバイダー、モデル名、推論エフォートを、分かる範囲で書いてください。分からない項目は推測せず「不明」としてください。',
}
