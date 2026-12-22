export type Delegation = { sourceAgentId: string; promptId: string }

export type DelegationResult = 'sent' | 'waiting' | 'failed'

export const delegationWaitMinutes = 10

export type DelegationPrompt = { id: string; name: string; text: string }

export type DelegationPromptInput = Omit<DelegationPrompt, 'id'>

export const maxDelegationNameLength = 40
export const maxDelegationTextLength = 8000

export const connectionCheckPrompt: DelegationPrompt = {
  id: 'connection-check',
  name: '疎通確認',
  text: 'エージェント間の依頼が届くかを確かめる動作確認です。作業やファイルの変更、調査は行わないでください。「受け取りました」に続けて、あなたのプロバイダー、モデル名、推論エフォートを、分かる範囲で書いてください。分からない項目は推測せず「不明」としてください。',
}
