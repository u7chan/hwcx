import { Hono } from 'hono'
import { validator } from 'hono/validator'
import type { McpToggleRequest } from '../../shared/mcp'
import { isProvider, providerLabels } from '../../shared/project'
import type { AuthBindings } from '../auth/auth'
import type { createMcp } from './mcp'

function parseMcpToggleRequest(body: unknown): McpToggleRequest | null {
  if (!body || typeof body !== 'object') return null
  const record = body as Record<string, unknown>
  if (typeof record.enabled !== 'boolean') return null
  if (record.target === 'connectors') {
    return { target: 'connectors', enabled: record.enabled }
  }
  if (
    record.target === 'server' &&
    (record.source === 'user' || record.source === 'connector') &&
    typeof record.id === 'string' &&
    record.id.length > 0 &&
    record.id.length <= 200 &&
    !/\p{Cc}/u.test(record.id) &&
    !(record.source === 'connector' && record.id === '_default')
  ) {
    return {
      target: 'server',
      source: record.source,
      id: record.id,
      enabled: record.enabled,
    }
  }
  return null
}

export function mcpRoutes(mcp: ReturnType<typeof createMcp>) {
  return new Hono<{ Bindings: AuthBindings }>()
    .get(
      '/mcp/:provider',
      validator('param', (param: { provider?: string }, c) =>
        isProvider(param.provider)
          ? { provider: param.provider }
          : c.json({ error: 'プロバイダーを確認してください' }, 400),
      ),
      validator('query', (query: { refresh?: string }) => query),
      async (c) => {
        const { provider } = c.req.valid('param')
        const rawRefresh = c.req.valid('query').refresh
        const refresh = rawRefresh === '1' || rawRefresh === 'true'
        return c.json(await mcp.get(provider, refresh), 200)
      },
    )
    .put(
      '/mcp/:provider',
      validator('param', (param: { provider?: string }, c) =>
        param.provider === 'codex' || param.provider === 'claude'
          ? { provider: param.provider as 'codex' | 'claude' }
          : c.json({ error: 'このプロバイダーの切り替えには未対応です' }, 400),
      ),
      validator('json', (body: McpToggleRequest, c) => {
        const parsed = parseMcpToggleRequest(body)
        return parsed ?? c.json({ error: '設定を確認してください' }, 400)
      }),
      async (c) => {
        const { provider } = c.req.valid('param')
        const result = await mcp.toggle(provider, c.req.valid('json'))
        if (!result.ok) {
          const message =
            result.error === 'not-installed'
              ? `${providerLabels[provider]} が未導入です`
              : 'MCP の設定を変更できませんでした'
          return c.json({ error: message }, result.error === 'not-installed' ? 503 : 500)
        }
        return c.json({ ok: true }, 200)
      },
    )
}
