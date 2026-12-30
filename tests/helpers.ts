import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import type { createApi } from '../src/server/api'
import { HistoryEvents } from '../src/server/conversation/events'
import { AgentMessages } from '../src/server/messaging/messages'

type App = ReturnType<typeof createApi>

export function submit(
  app: App,
  action: 'register' | 'login',
  pin: unknown = '012345',
  origin = 'http://localhost',
) {
  return app.request('/auth/' + action, {
    method: 'POST',
    headers: { origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  })
}

export function messageForm(fields: Record<string, unknown>) {
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    for (const item of [value].flat()) {
      if (typeof item === 'string' || item instanceof File) body.append(key, item)
    }
  }
  return body
}

export async function authorized(app: App, path: string) {
  const response = await submit(app, 'register')
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!
  return app.request(path, { headers: { cookie } })
}

export async function seedProject(dir: string) {
  const path = dir + '/sandbox'
  await Bun.$`git init -q -b main ${path}`
  await Bun.write(dir + '/projects.json', JSON.stringify([{ id: 'sandbox', path }]))
  await Bun.write(
    dir + '/agents.json',
    JSON.stringify(
      ['codex', 'claude', 'agy'].map((id) => ({
        id,
        projectId: 'sandbox',
        provider: id,
        name: id === 'codex' ? 'Codex' : id,
        worktreeId: 'main',
      })),
    ),
  )
}

export async function createSandbox() {
  const dir = mkdtempSync(tmpdir() + '/hwcx-test-')
  await seedProject(dir)
  return dir
}

export async function holdGitStatus(repository: string) {
  const [hook, running, released] = ['hook', 'running', 'released'].map(
    (name) => `${repository}/.git/status-${name}`,
  ) as [string, string, string]
  writeFileSync(
    hook,
    `#!/bin/sh
touch '${running}'
for attempt in $(seq 200); do [ -e '${released}' ] && break; sleep 0.02; done
exit 1
`,
    { mode: 0o755 },
  )
  await Bun.$`git -C ${repository} config core.fsmonitor ${`'${hook}'`}`
  return {
    untilRunning: async () => {
      while (!existsSync(running)) await Bun.sleep(5)
    },
    release: () => Bun.write(released, ''),
  }
}

export function withoutIds<T extends { id?: string }>(messages: T[]) {
  return messages.map(({ id: _id, ...message }) => message)
}

export function messagesInConversation(dir: string, threadPrefix: () => string | undefined) {
  const terminal = async () => ({
    address: '1',
    threadPrefix: threadPrefix(),
    starting: false,
    selection: undefined,
    context: null,
    status: undefined,
  })
  return new AgentMessages(dir, new HistoryEvents(), terminal)
}
