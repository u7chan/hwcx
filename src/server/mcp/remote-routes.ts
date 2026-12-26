import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { hwcxMcpName, type RemoteMcpServer } from '../../shared/mcp'
import type { AuthBindings } from '../auth/auth'
import { orderValidator, reorder } from '../order'
import { checkRemoteMcp } from './remote-check'
import { readRemoteMcp, writeRemoteMcp } from './remote-registry'

const namePattern = /^[A-Za-z0-9_-]{1,40}$/

function nameError(name: unknown) {
  if (typeof name !== 'string' || !namePattern.test(name))
    return '名前は半角の英数字、ハイフン、アンダースコアを使い、40文字以内で入力してください'
  if (name === hwcxMcpName) return `${hwcxMcpName} は使えない名前です`
}

function urlError(url: unknown) {
  const parsed = typeof url === 'string' ? URL.parse(url) : null
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol))
    return 'http:// か https:// で始まる URL を入力してください'
  if (parsed.username || parsed.password || parsed.search || parsed.hash)
    return '認証情報やパラメーターを含む URL は登録できません'
}

function rejection(errors: { [field in keyof RemoteMcpServer]?: string }) {
  return {
    error: Object.values(errors).filter(Boolean).join('\n'),
    invalidFields: (['name', 'url'] as const).filter((field) => errors[field]),
  }
}

export function remoteMcpRoutes(dir: string) {
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/remote-mcp', (c) => c.json({ servers: readRemoteMcp(dir) }, 200))
    .post(
      '/remote-mcp',
      validator('json', (body: RemoteMcpServer, c) => {
        const rejected = rejection({ name: nameError(body?.name), url: urlError(body?.url) })
        return rejected.error ? c.json(rejected, 400) : { name: body.name, url: body.url }
      }),
      (c) => {
        const server = c.req.valid('json')
        const servers = readRemoteMcp(dir)
        if (servers.some(({ name }) => name === server.name))
          return c.json(rejection({ name: '同じ名前の MCP が登録されています' }), 409)
        const next = [...servers, { ...server, enabled: true }]
        writeRemoteMcp(dir, next)
        return c.json({ servers: next }, 200)
      },
    )
    .put('/remote-mcp/order', orderValidator, (c) => {
      const servers = reorder(readRemoteMcp(dir), c.req.valid('json').ids, 'name')
      if (!servers)
        return c.json(
          { error: 'MCP の一覧が変わっています。再読み込みしてからお試しください' },
          409,
        )
      writeRemoteMcp(dir, servers)
      return c.json({ servers }, 200)
    })
    .patch(
      '/remote-mcp/:name',
      validator('json', (body: { enabled?: unknown }, c) =>
        typeof body?.enabled === 'boolean'
          ? { enabled: body.enabled }
          : c.json({ error: '設定を確認してください' }, 400),
      ),
      (c) => {
        const target = c.req.param('name')
        const { enabled } = c.req.valid('json')
        const servers = readRemoteMcp(dir)
        if (!servers.some(({ name }) => name === target))
          return c.json({ error: 'この MCP は登録されていません' }, 404)
        const next = servers.map((server) =>
          server.name === target ? { ...server, enabled } : server,
        )
        writeRemoteMcp(dir, next)
        return c.json({ servers: next }, 200)
      },
    )
    .delete('/remote-mcp/:name', (c) => {
      const next = readRemoteMcp(dir).filter(({ name }) => name !== c.req.param('name'))
      writeRemoteMcp(dir, next)
      return c.json({ servers: next }, 200)
    })
    .post('/remote-mcp/:name/check', async (c) => {
      const server = readRemoteMcp(dir).find(({ name }) => name === c.req.param('name'))
      if (!server) return c.json({ error: 'この MCP は登録されていません' }, 404)
      return c.json(await checkRemoteMcp(server.url), 200)
    })
}
