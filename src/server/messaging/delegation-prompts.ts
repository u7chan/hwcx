import { Hono } from 'hono'
import { validator } from 'hono/validator'
import {
  connectionCheckPrompt,
  delegationIcons,
  maxDelegationMessageLength,
  maxDelegationNameLength,
  maxDelegationTextLength,
  maxSourceInstructionLength,
  maxSourceMessageLength,
  builtInPrompts,
  type DelegationPrompt,
  type DelegationPromptInput,
} from '../../shared/delegation'
import type { AuthBindings } from '../auth/auth'
import { orderValidator, reorder } from '../order'
import { readSettings, writeSettings } from '../settings'

const unsetOptions = { icon: 'message', acceptsMessage: true, sourceInstruction: '' } as const

const settingsFile = (dir: string) => dir + '/delegation-prompts.json'

function readPrompts(dir: string) {
  const saved = readSettings<DelegationPrompt[]>(settingsFile(dir), [])
  const unsaved = builtInPrompts.filter(({ id }) => !saved.some((prompt) => prompt.id === id))
  return [...saved, ...unsaved].map((prompt) => ({
    ...unsetOptions,
    ...prompt,
  }))
}

export function findDelegationPrompt(dir: string, id: string) {
  return [...readPrompts(dir), connectionCheckPrompt].find((prompt) => prompt.id === id)
}

export function normalizeName(value: string, maxLength: number) {
  const name = value.trim().toWellFormed()
  if (name && name.length <= maxLength && !/\p{Cc}/u.test(name)) return name
}

export function normalizeText(value: string, maxLength: number) {
  const text = value.replaceAll('\r\n', '\n').trim().toWellFormed()
  if (text.length <= maxLength && !/[^\P{Cc}\n\t]/u.test(text)) return text
}

export function normalizeDelegationMessage(value: unknown) {
  if (value === undefined) return ''
  if (typeof value === 'string') return normalizeText(value, maxDelegationMessageLength)
}

export function normalizeSourceMessage(value: unknown) {
  if (value === undefined) return ''
  if (typeof value === 'string') return normalizeText(value, maxSourceMessageLength)
}

function normalizePrompt(body: DelegationPromptInput) {
  if (typeof body?.name !== 'string' || typeof body.text !== 'string') return
  if (typeof body.sourceInstruction !== 'string') return
  const name = normalizeName(body.name, maxDelegationNameLength)
  const text = normalizeText(body.text, maxDelegationTextLength)
  const sourceInstruction = normalizeText(body.sourceInstruction, maxSourceInstructionLength)
  const { icon, acceptsMessage } = body
  if (!name || sourceInstruction === undefined) return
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
  function isNameTaken(name: string) {
    return [...readPrompts(dir), connectionCheckPrompt].some((prompt) => prompt.name === name)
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
    .put('/delegation-prompts/order', orderValidator, (c) => {
      const prompts = reorder(readPrompts(dir), c.req.valid('json').ids)
      if (!prompts)
        return c.json(
          { error: '依頼の一覧が変わっています。再読み込みしてからお試しください' },
          409,
        )
      return c.json(save(prompts), 200)
    })
    .put('/delegation-prompts/:id', promptValidator, (c) => {
      const id = c.req.param('id')
      const input = c.req.valid('json')
      const prompts = readPrompts(dir)
      const current = prompts.find((prompt) => prompt.id === id)
      if (!current) return c.json({ error: 'この依頼は削除されています' }, 404)
      const renamed = input.name !== current.name
      if (renamed && isNameTaken(input.name)) return c.json({ error: duplicateNameError }, 409)
      return c.json(
        save(prompts.map((prompt) => (prompt.id === id ? { id, ...input } : prompt))),
        200,
      )
    })
    .delete('/delegation-prompts/:id', (c) => {
      const id = c.req.param('id')
      if (builtInPrompts.some((prompt) => prompt.id === id))
        return c.json({ error: 'この依頼は削除できません' }, 400)
      return c.json(save(readPrompts(dir).filter((prompt) => prompt.id !== id)), 200)
    })
}
