import { Hono } from 'hono'
import { validator } from 'hono/validator'
import {
  isIsolatedProvider,
  type IsolatedProvider,
  type NewIsolatedAgent,
} from '../../shared/isolation'
import type { AuthBindings } from '../auth/auth'
import { runInBackground } from '../background'
import type { HistoryEvents } from '../conversation/events'
import { findTarget, readNames, savedAgents } from '../projects/agents'
import type { Launch } from '../projects/launch'
import { getCatalog, offersModel } from '../providers/models'
import { finishChatGptLogin, logOutOfChatGpt, startChatGptLogin } from './chatgpt-login'
import { requireIsolation } from './container'
import { createIsolatedAgent, parseNewIsolatedAgent } from './create-agent'
import { readFolders } from './folders'
import { prepareImage } from './image'
import { IsolationError } from './isolation-error'
import {
  readIsolationSettings,
  removeClaudeToken,
  saveClaudeToken,
  setIsolationEnabled,
} from './settings'
import { checkClaudeToken, isClaudeToken } from './token-check'
import { listUsageLogs, readToolCall, readUsageLog } from './usage-log'

const unreadableLogError = '記録を読み取れませんでした'
const missingAgentError = '依頼元のエージェントが見つかりません'
const tokenErrors = {
  invalid: 'このトークンは使えません。発行し直してください',
  unconfirmed: 'トークンを確認できませんでした。もう一度お試しください',
}

function currentAgents(dir: string) {
  const names = readNames(dir)
  return savedAgents(dir).map((agent) => ({
    ...agent,
    name: names[agent.projectId + '/' + agent.id] ?? agent.name,
  }))
}

type Dependencies = {
  launch: Launch
  events: HistoryEvents
  checkToken?: typeof checkClaudeToken
  buildImage?: typeof prepareImage
}

export function isolationRoutes(
  dir: string,
  { launch, events, checkToken = checkClaudeToken, buildImage = prepareImage }: Dependencies,
) {
  function findSource(id: string) {
    const agent = savedAgents(dir).find((item) => item.id === id)
    const target = agent && !agent.isolation && findTarget(dir, id)
    return target ? { agent, root: target.cwd } : undefined
  }
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/isolation', (c) => c.json(readIsolationSettings(dir), 200))
    .put(
      '/isolation',
      validator('json', (body: { provider: IsolatedProvider; enabled: boolean }, c) =>
        isIsolatedProvider(body?.provider) && typeof body.enabled === 'boolean'
          ? { provider: body.provider, enabled: body.enabled }
          : c.json({ error: '設定を確認してください' }, 400),
      ),
      (c) => {
        const { provider, enabled } = c.req.valid('json')
        setIsolationEnabled(dir, provider, enabled)
        if (enabled) runInBackground('isolation image', buildImage())
        return c.json(readIsolationSettings(dir), 200)
      },
    )
    .put(
      '/isolation/token',
      validator('json', (body: { token: string }, c) => {
        const token = typeof body?.token === 'string' ? body.token.replace(/\s/g, '') : ''
        return isClaudeToken(token)
          ? { token }
          : c.json({ error: 'sk-ant-oat で始まるトークンを貼り付けてください' }, 400)
      }),
      async (c) => {
        const { token } = c.req.valid('json')
        const result = await checkToken(token).catch(() => 'unconfirmed' as const)
        if (result !== 'valid')
          return c.json({ error: tokenErrors[result] }, result === 'invalid' ? 400 : 503)
        saveClaudeToken(dir, token)
        return c.json(readIsolationSettings(dir), 200)
      },
    )
    .delete('/isolation/token', (c) => {
      removeClaudeToken(dir)
      return c.json(readIsolationSettings(dir), 200)
    })
    .post('/isolation/chatgpt/login', (c) => c.json({ url: startChatGptLogin(dir) }, 200))
    .put(
      '/isolation/chatgpt',
      validator('json', (body: { callbackUrl: string }, c) =>
        typeof body?.callbackUrl === 'string'
          ? { callbackUrl: body.callbackUrl }
          : c.json({ error: 'アドレスを貼り付けてください' }, 400),
      ),
      async (c) => {
        try {
          await finishChatGptLogin(dir, c.req.valid('json').callbackUrl)
          return c.json(readIsolationSettings(dir), 200)
        } catch (error) {
          if (error instanceof IsolationError) return c.json({ error: error.message }, 400)
          console.error(c.req.path, error)
          return c.json({ error: 'ChatGPT に接続できませんでした。もう一度お試しください' }, 503)
        }
      },
    )
    .delete('/isolation/chatgpt', async (c) => {
      const revoked = await logOutOfChatGpt(dir)
      return c.json({ ...readIsolationSettings(dir), revoked }, 200)
    })
    .get('/isolation/logs', (c) => c.json(listUsageLogs(dir, currentAgents(dir)), 200))
    .get('/isolation/logs/:id', (c) => {
      try {
        const log = readUsageLog(dir, currentAgents(dir), c.req.param('id'))
        return log ? c.json(log, 200) : c.json({ error: 'まだ記録がありません' }, 404)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: unreadableLogError }, 503)
      }
    })
    .get('/isolation/logs/:id/calls/:callId', (c) => {
      const { id, callId } = c.req.param()
      try {
        const call = readToolCall(dir, id, callId)
        return call ? c.json(call, 200) : c.json({ error: 'この記録は残っていません' }, 404)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: unreadableLogError }, 503)
      }
    })
    .get('/agents/:id/folders', async (c) => {
      const source = findSource(c.req.param('id'))
      if (!source) return c.json({ error: missingAgentError }, 404)
      try {
        return c.json(await readFolders(source.root), 200)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: 'フォルダーの一覧を取得できませんでした' }, 503)
      }
    })
    .post(
      '/agents/:id/isolated-agents',
      validator('json', async (body: NewIsolatedAgent, c) => {
        const request = parseNewIsolatedAgent(body)
        if (!request) return c.json({ error: '依頼の内容を確認してください' }, 400)
        const { provider, model, effort } = request
        if (model !== undefined || effort !== undefined) {
          const offered = offersModel(
            await getCatalog({ allowExpired: true }),
            provider,
            model,
            effort,
          )
          if (!offered) return c.json({ error: 'モデルを選び直してください' }, 400)
        }
        return request
      }),
      async (c) => {
        const source = findSource(c.req.param('id'))
        if (!source) return c.json({ error: missingAgentError }, 404)
        try {
          const request = c.req.valid('json')
          requireIsolation(dir, request.provider)
          const { agent, started } = await createIsolatedAgent(dir, source, request, launch)
          events.changed()
          runInBackground(
            'isolated agent ' + agent.id,
            started.finally(() => events.changed()),
          )
          return c.json(agent, 201)
        } catch (error) {
          if (error instanceof IsolationError) return c.json({ error: error.message }, 409)
          console.error(c.req.path, error)
          return c.json({ error: '隔離エージェントを作れませんでした' }, 503)
        }
      },
    )
}
