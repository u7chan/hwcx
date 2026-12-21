import { Hono } from 'hono'
import { validator } from 'hono/validator'
import type { PreviewPorts } from '../../shared/ports'
import type { AuthBindings } from '../auth/auth'
import { previewUrlTemplates } from '../messaging/config'
import { projectList } from '../projects/agents'
import type { agentTerminalPids } from '../terminal/terminal'
import { listPreviewPorts, parsePortRange, stopPreviewPort } from './ports'

export function portRoutes(
  dir: string,
  env: Record<string, string | undefined>,
  getTerminalPids: typeof agentTerminalPids,
) {
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/ports', async (c) => {
      const range = parsePortRange(env.HWCX_PREVIEW_PORTS)
      const empty: PreviewPorts = {
        range: range ?? null,
        urls: previewUrlTemplates(env),
        ports: [],
      }
      if (!range) return c.json(empty, 200)
      try {
        const terminalPids = await getTerminalPids().catch(() => new Map<number, string>())
        const ports = await listPreviewPorts(range, terminalPids, projectList(dir))
        return c.json({ ...empty, ports }, 200)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: 'ポートの一覧を取得できません' }, 503)
      }
    })
    .post(
      '/ports/stop',
      validator('json', (body: { port: number; pid: number }, c) =>
        Number.isInteger(body?.port) && Number.isInteger(body?.pid)
          ? { port: body.port, pid: body.pid }
          : c.json({ error: 'ポートを指定してください' }, 400),
      ),
      async (c) => {
        const range = parsePortRange(env.HWCX_PREVIEW_PORTS)
        if (!range) return c.json({ error: 'プレビュー用のポートが設定されていません' }, 404)
        const { port, pid } = c.req.valid('json')
        try {
          const stopped = await stopPreviewPort(range, await getTerminalPids(), port, pid)
          if (!stopped) return c.json({ error: 'すでに止まっています' }, 404)
          return c.json({ ok: true }, 200)
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: '止められませんでした' }, 503)
        }
      },
    )
}
