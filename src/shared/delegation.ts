export type Delegation = { sourceAgentId: string; promptId: string }

export type DelegationPrompt = { id: string; name: string; text: string }

export const delegationPrompts: DelegationPrompt[] = [
  {
    id: 'echo',
    name: 'Echo',
    text: 'エージェント間の依頼が届くかを確かめる動作確認です。作業やファイルの変更は行わず、「受け取りました」とだけ回答してください。',
  },
]
