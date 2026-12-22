import { Hono } from 'hono'
import { validator } from 'hono/validator'
import {
  connectionCheckPrompt,
  delegationIcons,
  maxDelegationMessageLength,
  maxDelegationNameLength,
  maxDelegationTextLength,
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

- 対象は、デフォルトブランチとの差分と、未コミットの変更（新規ファイルを含む）です。どちらもなければ、直近のコミットを対象にしてください。
- 不具合、考慮の抜け、セキュリティの問題、消し忘れを優先し、好みの問題は指摘しないでください。
- AGENTS.md や CLAUDE.md など、リポジトリの決まりに沿っているかも確認してください。
- ファイルの変更、コミット、プッシュはしないでください。

回答には、確認した範囲（ブランチとコミット）と、重要な順に並べた指摘を書いてください。指摘ごとに、ファイルと行、問題が起きる条件、直し方の案を添えてください。指摘がなければ「LGTM」と書いてください。

回答の最後に、依頼元のエージェントに向けて「指摘が妥当かを確かめ、対応方針をユーザーに報告してください。ユーザーの指示があるまで修正はしないでください」と書いてください。`,
}

const unsetOptions = { icon: 'message', acceptsMessage: true } as const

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
  const name = body.name.trim().toWellFormed()
  const text = normalizeText(body.text, maxDelegationTextLength)
  const { icon, acceptsMessage } = body
  if (!name || name.length > maxDelegationNameLength || /\p{Cc}/u.test(name)) return
  if (!text || typeof acceptsMessage !== 'boolean') return
  if (!delegationIcons.some((preset) => preset === icon)) return
  return { name, text, icon, acceptsMessage }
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
