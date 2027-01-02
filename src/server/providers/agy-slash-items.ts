import type { SlashItem } from '../../shared/slash-items'
import { readSettings, writeSettings } from '../settings'
import { jsonMessages } from './records'

type AcpMessage = {
  id?: number
  result?: { sessionId?: string }
  error?: unknown
  method?: string
  params?: {
    update?: {
      sessionUpdate?: string
      availableCommands?: { name: string; description?: string }[]
    }
  }
}

const inquiryTimeoutMs = 20_000
const terminalOnlyCommands = ['usage']
const builtins = [
  'agy-customizations',
  'antigravity-guide',
  'boost',
  'browser',
  'goal',
  'grill-me',
  'learn',
  'plan',
  'run-workflow',
  'schedule',
  'swarm',
  'teamwork',
]

async function inquire(cwd: string, sessionFile: string, command: string[]) {
  const proc = Bun.spawn(command, {
    cwd,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: inquiryTimeoutMs,
    killSignal: 'SIGKILL',
  })
  let lastId = 0
  async function request(method: string, params: object) {
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++lastId, method, params }) + '\n')
    await proc.stdin.flush()
    return lastId
  }
  const session = { cwd, mcpServers: [] }
  const savedSession = readSettings<string | null>(sessionFile, null)
  let resumeId: number | undefined
  let createId: number | undefined
  let opened = false
  let items: SlashItem[] | undefined
  try {
    const initializeId = await request('initialize', { protocolVersion: 1, clientCapabilities: {} })
    for await (const message of jsonMessages<AcpMessage>(proc.stdout)) {
      const { id, result, error, params } = message
      const update = params?.update
      if (update?.sessionUpdate === 'available_commands_update')
        items = (update.availableCommands ?? [])
          .filter(({ name }) => !terminalOnlyCommands.includes(name))
          .map(({ name, description = '' }) => ({
            name,
            description,
            insertText: `/${name} `,
            group: builtins.includes(name) ? 'builtin' : 'skill',
          }))
      else if (id !== undefined && error && id !== resumeId)
        throw new Error('Antigravity request failed')
      else if (id === initializeId && savedSession)
        resumeId = await request('session/resume', { ...session, sessionId: savedSession })
      else if (id === initializeId || (id !== undefined && id === resumeId && error))
        createId = await request('session/new', session)
      else if (id !== undefined && (id === resumeId || id === createId)) {
        if (id === createId) writeSettings(sessionFile, result!.sessionId)
        opened = true
      }
      if (opened && items) return items
    }
    throw new Error('Antigravity disconnected')
  } finally {
    proc.kill()
    await proc.exited
  }
}

let lastInquiry: Promise<unknown> = Promise.resolve()

export function readAgySlashItems(cwd: string, dir: string, command = ['agy', 'acp']) {
  const inquiry = lastInquiry.then(() => inquire(cwd, dir + '/agy-slash-session.json', command))
  lastInquiry = inquiry.catch(() => {})
  return inquiry
}
