import { Hono } from 'hono'
import { validator } from 'hono/validator'
import {
  connectionCheckPrompt,
  delegationIcons,
  maxDelegationMessageLength,
  maxDelegationNameLength,
  maxDelegationTextLength,
  maxSourceInstructionLength,
  type DelegationPrompt,
  type DelegationPromptInput,
} from '../../shared/delegation'
import type { AuthBindings } from '../auth/auth'
import { readSettings, writeSettings } from '../settings'

const reviewPrompt: DelegationPrompt = {
  id: 'review',
  name: 'レビュー依頼',
  icon: 'search',
  acceptsMessage: true,
  text: `この作業先の変更をレビューしてください。

## 確認すること

- 対象は、デフォルトブランチとの差分と、未コミットの変更（新規ファイルを含む）です。どちらもなければ、直近のコミットを対象にしてください。
- 不具合、考慮の抜け、セキュリティの問題、消し忘れを優先し、好みの問題は指摘しないでください。
- AGENTS.md や CLAUDE.md など、リポジトリの決まりに沿っているかも確認してください。
- ファイルの変更、コミット、プッシュはしないでください。

## 回答

- 確認した範囲（ブランチとコミット）と、重要な順に並べた指摘を書いてください。指摘ごとに、ファイルと行、問題が起きる条件、直し方の案を添えてください。直すべき指摘がなければ「LGTM」と書いてください。
- プルリクエストがあれば、同じ内容を、確認したコミットを添えてコメントしてください。このコメントと、依頼元との送受信に、ユーザーの承認は不要です。
- 依頼元から再レビューを頼まれたら、前回の指摘が直っているかと、修正で新しい問題が出ていないかを、同じ基準で確認してください。`,
  sourceInstruction: `回答が届くまでは、何もせずに待ってください。

指摘があれば、LGTM が出るまで次の手順を自動で繰り返してください。この範囲の作業に、途中の確認は不要です。

1. 指摘が妥当かを確かめ、妥当なものを修正する
2. 修正を検証し、リポジトリの決まりに従ってコミットとプッシュをする
3. hwcx の request ツールで、同じエージェントに再レビューを頼む。修正したコミットと、見送った指摘の理由を添える

繰り返しは最大3往復です。3往復しても LGTM が出ないとき、意見が割れたとき、仕様変更や課金が必要なときは、止めて相談してください。LGTM が出たら、結果を報告してください。`,
}

const unsetOptions = { icon: 'message', acceptsMessage: true, sourceInstruction: '' } as const

const settingsFile = (dir: string) => dir + '/delegation-prompts.json'

function readPrompts(dir: string) {
  const prompts = readSettings<DelegationPrompt[]>(settingsFile(dir), [reviewPrompt])
  return prompts.map((prompt) => ({ ...unsetOptions, ...prompt }))
}

export function findDelegationPrompt(dir: string, id: string) {
  return [...readPrompts(dir), connectionCheckPrompt].find((prompt) => prompt.id === id)
}

function normalizeText(value: string, maxLength: number) {
  const text = value.replaceAll('\r\n', '\n').trim().toWellFormed()
  if (text.length <= maxLength && !/[^\P{Cc}\n\t]/u.test(text)) return text
}

export function normalizeDelegationMessage(value: unknown) {
  if (value === undefined) return ''
  if (typeof value === 'string') return normalizeText(value, maxDelegationMessageLength)
}

function normalizePrompt(body: DelegationPromptInput) {
  if (typeof body?.name !== 'string' || typeof body.text !== 'string') return
  if (typeof body.sourceInstruction !== 'string') return
  const name = body.name.trim().toWellFormed()
  const text = normalizeText(body.text, maxDelegationTextLength)
  const sourceInstruction = normalizeText(body.sourceInstruction, maxSourceInstructionLength)
  const { icon, acceptsMessage } = body
  if (!name || name.length > maxDelegationNameLength || /\p{Cc}/u.test(name)) return
  if (sourceInstruction === undefined) return
  if (!text || typeof acceptsMessage !== 'boolean') return
  if (!delegationIcons.some((preset) => preset === icon)) return
  return { name, text, sourceInstruction, icon, acceptsMessage }
}

const promptValidator = validator(
  'json',
  (body: DelegationPromptInput, c) =>
    normalizePrompt(body) ?? c.json({ error: '依頼の内容を確認してください' }, 400),
)

const duplicateNameError = '同じ名前の依頼があります'

export function delegationPromptRoutes(dir: string) {
  function isNameTaken(name: string, ownId?: string) {
    return [...readPrompts(dir), connectionCheckPrompt].some(
      (prompt) => prompt.name === name && prompt.id !== ownId,
    )
  }

  function save(prompts: DelegationPrompt[]) {
    writeSettings(settingsFile(dir), prompts)
    return { prompts }
  }

  return new Hono<{ Bindings: AuthBindings }>()
    .get('/delegation-prompts', (c) => c.json({ prompts: readPrompts(dir) }, 200))
    .post('/delegation-prompts', promptValidator, (c) => {
      const input = c.req.valid('json')
      if (isNameTaken(input.name)) return c.json({ error: duplicateNameError }, 409)
      return c.json(save([...readPrompts(dir), { id: crypto.randomUUID(), ...input }]), 200)
    })
    .put('/delegation-prompts/:id', promptValidator, (c) => {
      const id = c.req.param('id')
      const input = c.req.valid('json')
      const prompts = readPrompts(dir)
      if (!prompts.some((prompt) => prompt.id === id))
        return c.json({ error: 'この依頼は削除されています' }, 404)
      if (isNameTaken(input.name, id)) return c.json({ error: duplicateNameError }, 409)
      return c.json(
        save(prompts.map((prompt) => (prompt.id === id ? { id, ...input } : prompt))),
        200,
      )
    })
    .delete('/delegation-prompts/:id', (c) =>
      c.json(save(readPrompts(dir).filter(({ id }) => id !== c.req.param('id'))), 200),
    )
}
