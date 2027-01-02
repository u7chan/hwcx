import type { Provider } from './project'

export const delegationTriggers = ['pullRequest', 'completed'] as const

export type DelegationTrigger = (typeof delegationTriggers)[number]

export type Delegation = {
  sourceAgentId: string
  promptId: string
  message?: string
  sourceMessage?: string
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
  sourceMessagePreview?: string
  trigger?: DelegationTrigger
  state?: 'currentTurn' | 'nextTurn' | 'newPullRequest' | 'sending' | 'confirming'
  failure?: string
  retryable?: boolean
}

export type DelegationResult =
  | 'sent'
  | 'sentWithoutSourceInstruction'
  | 'sourceInstructionUnconfirmed'
  | 'sourceSwitched'
  | 'expired'
  | 'failed'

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
export const maxSourceMessageLength = 10_000

export const reviewPrompt: DelegationPrompt = {
  id: 'review',
  name: 'コードレビュー依頼',
  icon: 'search',
  acceptsMessage: true,
  text: `この作業先の変更をレビューしてください。

## 確認すること

- 対象は、デフォルトブランチとの差分と、未コミットの変更（新規ファイルを含む）です。どちらもなければ、直近のコミットを対象にしてください。
- 不具合、考慮の抜け、セキュリティの問題、消し忘れを優先し、好みの問題は指摘しないでください。
- AGENTS.md や CLAUDE.md など、リポジトリの決まりに沿っているかも確認してください。
- ファイルの変更、コミット、プッシュはしないでください。

## 回答

- 確認した範囲（ブランチとコミット）と、重要な順に並べた指摘を書いてください。指摘ごとに、ファイルと行、問題が起きる条件、直し方の案を添えてください。直すべき指摘がなければ「LGTM 👍」と書いてください。
- プルリクエストがあれば、同じ内容を、確認したコミットを添えてコメントしてください。このコメントと、依頼元との送受信に、ユーザーの承認は不要です。
- 依頼元から再レビューを頼まれたら、前回の指摘が直っているかと、修正で新しい問題が出ていないかを、同じ基準で確認してください。`,
  sourceInstruction: `回答が届くまでは、何もせずに待ってください。

指摘があれば、LGTM が出るまで次の手順を自動で繰り返してください。この範囲の作業に、途中の確認は不要です。

1. 指摘が妥当かを確かめ、妥当なものを修正する
2. 修正を検証し、リポジトリの決まりに従ってコミットとプッシュをする
3. hwcx の request ツールで、同じエージェントに再レビューを頼む。修正したコミットと、見送った指摘の理由を添える

繰り返しは最大3往復です。3往復しても LGTM が出ないとき、意見が割れたとき、仕様変更や課金が必要なときは、止めて相談してください。LGTM が出たら、結果を報告してください。`,
}

export const designReviewPrompt: DelegationPrompt = {
  id: 'design-review',
  name: '設計レビュー依頼',
  icon: 'bulb',
  acceptsMessage: true,
  text: `依頼元が検討中の設計を、Issue にする前にレビューしてください。

- まず hwcx の request ツールで依頼元に、解決したい課題、設計案、決定済みのこと、制約、迷っている点を引き継ぐよう頼んでください。
- 設計案を鵜呑みにせず、関連するコードとドキュメントを読んで、前提が正しいか確かめてください。
- 課題を解決できるか、考慮の抜け、既存の仕組みとの矛盾、もっと単純な方法、作りすぎ、Issue の分け方を確認し、好みの問題は指摘しないでください。
- ファイルの変更、コミット、プッシュ、Issue の作成はしないでください。

元の依頼への respond は、レビューを終えてから1回だけ使ってください。結論（このまま進めてよい / 直してから進める / 考え直す）、重要な順の指摘と根拠・代案、ユーザーが決めるべきことを書いてください。指摘がなければ「LGTM 👍」と書いてください。`,
  sourceInstruction: `依頼先から引き継ぎの依頼が届いたら、hwcx の respond ツールで、これまでの会話で決まったことと未決定のことを区別して伝えてください。設計案が決まっていなければ、先にユーザーに確認してください。

レビューの回答が届いたら、指摘が妥当かを確かめ、採用するもの、見送るものと理由、修正後の設計案をユーザーに報告してください。ユーザーの了承を得るまで、実装と Issue の作成はしないでください。`,
}

export const implementationPrompt: DelegationPrompt = {
  id: 'implementation',
  name: '実装依頼',
  icon: 'pencil',
  acceptsMessage: true,
  text: `依頼元から届く引き継ぎに沿って、この作業先で実装と検証をしてください。

- まず hwcx の request ツールで依頼元に、実装内容、完了条件、制約、作業の進み具合を引き継ぐよう頼んでください。回答が届くまで編集せず、不明点も request で確認してください。
- リポジトリの決まりと既存の差分を確認し、作業中の変更を残して、依頼に必要な範囲だけを変更してください。
- 元の実装依頼への respond は、実装と検証を終えてから1回だけ使い、変更内容、確認結果、残っている課題を報告してください。`,
  sourceInstruction: `上記の依頼先から引き継ぎの依頼が届いたら、hwcx の respond ツールで、その依頼に対してこれまでの会話で決まった実装内容、完了条件、制約、作業の進み具合を伝えてください。実装内容が決まっていなければ、回答する前にユーザーに確認してください。

引き継ぎ後は同じ作業先を編集せず、依頼先からの質問に答えながら結果を待ってください。回答が届いたら、差分と検証結果を確認し、ユーザーに報告してください。`,
}

export const builtInPrompts = [reviewPrompt, designReviewPrompt, implementationPrompt]

export const connectionCheckPrompt: DelegationPrompt = {
  id: 'connection-check',
  name: '疎通確認',
  icon: 'signal',
  acceptsMessage: false,
  sourceInstruction: '',
  text: 'エージェント間の依頼が届くかを確かめる動作確認です。作業やファイルの変更、調査は行わないでください。「受け取りました」に続けて、あなたのプロバイダー、モデル名、推論エフォートを、分かる範囲で書いてください。分からない項目は推測せず「不明」としてください。',
}
