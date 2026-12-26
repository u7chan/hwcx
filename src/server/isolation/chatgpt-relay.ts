import { chmodSync, rmSync } from 'node:fs'
import { chatGptAccess, LoginRequiredError, openAiApi, type ChatGptAccess } from './chatgpt-login'

export const openAiPath = '/openai/v1/'
export const openAiHost = new URL(openAiApi).host

const responsesPath = openAiPath + 'responses'
const maxBodyBytes = 128 * 1024 * 1024
const sentHeaders =
  /^(?:accept|content-type|content-encoding|originator|user-agent|session-id|thread-id|x-client-request-id|x-codex-.+)$/
const returnedHeaders = /^(?:content-type|retry-after|x-request-id|x-codex-.+|openai-model)$/

function pickHeaders(headers: Headers, picked: RegExp) {
  return [...headers].filter(([name]) => picked.test(name))
}

function refuse(status: number, message: string) {
  return Response.json({ error: { message } }, { status })
}

async function forward(req: Request, dir: string) {
  const body = await req.arrayBuffer()
  const headers = pickHeaders(req.headers, sentHeaders)
  const send = ({ token }: ChatGptAccess) =>
    fetch(openAiApi + '/responses', {
      method: 'POST',
      body,
      headers: [...headers, ['authorization', 'Bearer ' + token]],
      signal: req.signal,
      timeout: false,
    } as RequestInit)
  const access = await chatGptAccess(dir)
  const first = await send(access)
  if (first.status !== 401) return first
  await first.body?.cancel()
  return send(await chatGptAccess(dir, access))
}

export function openChatGptRelay(path: string, dir: string, onForward: () => void) {
  rmSync(path, { force: true })
  const relay = Bun.serve({
    unix: path,
    idleTimeout: 0,
    maxRequestBodySize: maxBodyBytes,
    async fetch(req) {
      if (req.method !== 'POST' || new URL(req.url).pathname !== responsesPath)
        return refuse(403, 'HWCX does not relay this request')
      onForward()
      try {
        const { body, status, headers } = await forward(req, dir)
        return new Response(body, { status, headers: pickHeaders(headers, returnedHeaders) })
      } catch (error) {
        if (error instanceof LoginRequiredError)
          return refuse(401, 'HWCX の設定の「隔離モード」で、ChatGPT にログインしてください')
        if (!req.signal.aborted)
          console.error('chatgpt relay', error instanceof Error ? error.message : error)
        return refuse(503, 'HWCX から ChatGPT に接続できませんでした')
      }
    },
  })
  chmodSync(path, 0o600)
  return relay
}
