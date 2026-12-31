export const maxSystemPromptLength = 7000

export const defaultSystemPrompt =
  '- GitHub の PR・Issue・コメントに画像や動画を載せるときは、gh の `--attach <ファイル>` で添付する（gh 2.99.0 以降。`gh pr create/edit/comment` と `gh issue create/edit/comment` で使える）。本文に `![説明](パス)` と書けば、その位置に表示される。画像用のブランチやコミットは作らない。'

export type SystemPromptSettings = { text: string; includeEnvironment: boolean }

export type SystemPromptOutdated = 'terminal' | 'conversation'
