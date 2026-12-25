import { Hono } from 'hono'
import { validator } from 'hono/validator'
import {
  maxFavoritePromptNameLength,
  maxFavoritePromptTextLength,
  type FavoritePrompt,
  type FavoritePromptInput,
} from '../../shared/favorite-prompt'
import type { AuthBindings } from '../auth/auth'
import { normalizeName, normalizeText } from '../messaging/delegation-prompts'
import { readFavoritePrompts, writeFavoritePrompts } from './registry'

function normalizePrompt(body: FavoritePromptInput) {
  if (typeof body?.name !== 'string' || typeof body.text !== 'string') return
  const name = normalizeName(body.name, maxFavoritePromptNameLength)
  const text = normalizeText(body.text, maxFavoritePromptTextLength)
  if (name && text) return { name, text }
}

const promptValidator = validator(
  'json',
  (body: FavoritePromptInput, c) =>
    normalizePrompt(body) ?? c.json({ error: '名前と本文を確認してください' }, 400),
)

const missingProjectError = 'プロジェクトが見つかりません'
const duplicateNameError = '同じ名前のプロンプトがあります'

export function favoritePromptRoutes(dir: string) {
  function save(projectId: string, prompts: FavoritePrompt[]) {
    writeFavoritePrompts(dir, projectId, prompts)
    return { prompts }
  }

  return new Hono<{ Bindings: AuthBindings }>()
    .post('/projects/:projectId/favorite-prompts', promptValidator, (c) => {
      const projectId = c.req.param('projectId')
      const input = c.req.valid('json')
      const prompts = readFavoritePrompts(dir, projectId)
      if (!prompts) return c.json({ error: missingProjectError }, 404)
      if (prompts.some(({ name }) => name === input.name))
        return c.json({ error: duplicateNameError }, 409)
      return c.json(save(projectId, [...prompts, { id: crypto.randomUUID(), ...input }]), 200)
    })
    .put('/projects/:projectId/favorite-prompts/:id', promptValidator, (c) => {
      const { projectId, id } = c.req.param()
      const input = c.req.valid('json')
      const prompts = readFavoritePrompts(dir, projectId)
      if (!prompts) return c.json({ error: missingProjectError }, 404)
      if (!prompts.some((prompt) => prompt.id === id))
        return c.json({ error: 'このプロンプトは削除されています' }, 404)
      if (prompts.some((prompt) => prompt.name === input.name && prompt.id !== id))
        return c.json({ error: duplicateNameError }, 409)
      return c.json(
        save(
          projectId,
          prompts.map((prompt) => (prompt.id === id ? { id, ...input } : prompt)),
        ),
        200,
      )
    })
    .delete('/projects/:projectId/favorite-prompts/:id', (c) => {
      const { projectId, id } = c.req.param()
      const prompts = readFavoritePrompts(dir, projectId)
      if (!prompts) return c.json({ error: missingProjectError }, 404)
      return c.json(
        save(
          projectId,
          prompts.filter((prompt) => prompt.id !== id),
        ),
        200,
      )
    })
}
