import { Hono } from 'hono'
import { validator } from 'hono/validator'
import type { SystemPromptSettings } from '../../shared/system-prompt'
import type { AuthBindings } from '../auth/auth'
import type { HistoryEvents } from '../conversation/events'
import {
  availableEnvironment,
  normalizeSystemPrompt,
  readSystemPromptSettings,
  writeSystemPromptSettings,
} from './system-prompt'

export function systemPromptRoutes(
  dir: string,
  env: Record<string, string | undefined>,
  events: Pick<HistoryEvents, 'changed'>,
) {
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/system-prompt', (c) =>
      c.json({ ...readSystemPromptSettings(dir), environment: availableEnvironment(env) }),
    )
    .put(
      '/system-prompt',
      validator('json', (body: SystemPromptSettings, c) => {
        const text = normalizeSystemPrompt(body?.text)
        if (text === undefined) return c.json({ error: '本文を確認してください' }, 400)
        if (typeof body.includeEnvironment !== 'boolean')
          return c.json({ error: '設定を確認してください' }, 400)
        return { text, includeEnvironment: body.includeEnvironment }
      }),
      (c) => {
        const settings = c.req.valid('json')
        writeSystemPromptSettings(dir, settings)
        events.changed()
        return c.json(settings, 200)
      },
    )
}
