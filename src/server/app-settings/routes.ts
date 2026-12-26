import { Hono } from 'hono'
import { validator } from 'hono/validator'
import type { AppSettings } from '../../shared/app-settings'
import type { AuthBindings } from '../auth/auth'
import type { saveClaudeCompactionWindow } from '../providers/claude-settings'
import { isRegisteredProject } from '../projects/registry'
import { areAppSettingsChanges, changeAppSettings, readAppSettings } from './app-settings'
import { isLastChoice, readLastChoices, saveLastChoice } from './last-choices'

export function appSettingsRoutes(
  dir: string,
  saveStandardCompaction: typeof saveClaudeCompactionWindow,
) {
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/settings', (c) => c.json(readAppSettings(dir)))
    .patch(
      '/settings',
      validator('json', (body: Partial<AppSettings>, c) =>
        areAppSettingsChanges(body) ? body : c.json({ error: '設定を確認してください' }, 400),
      ),
      async (c) => {
        const changes = c.req.valid('json')
        if (changes.standardCompactionWindow) {
          try {
            await saveStandardCompaction(changes.standardCompactionWindow)
          } catch (error) {
            console.error(c.req.path, error)
            return c.json({ error: 'Claude Code の設定を変更できませんでした' }, 500)
          }
        }
        return c.json(changeAppSettings(dir, changes), 200)
      },
    )
    .get('/last-choices', (c) => c.json(readLastChoices(dir)))
    .put(
      '/last-choices',
      validator('json', (body: { key: string; value: string }, c) =>
        isLastChoice(body?.key, body?.value, (id) => isRegisteredProject(dir, id))
          ? { key: body.key, value: body.value }
          : c.json({ error: '設定を確認してください' }, 400),
      ),
      (c) => {
        const { key, value } = c.req.valid('json')
        saveLastChoice(dir, key, value)
        return c.json({ ok: true }, 200)
      },
    )
}
