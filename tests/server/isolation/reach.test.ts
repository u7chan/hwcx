import { afterEach, beforeEach, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { createApi } from '../../../src/server/api'
import type { WorkspaceFile } from '../../../src/server/conversation/workspace-tree'
import { copyShownFolders } from '../../../src/server/isolation/folders'
import { savedAgents, updateAgent } from '../../../src/server/projects/agents'
import { addFavoritePath } from '../../../src/server/projects/registry'
import { createSandbox, submit } from '../../helpers'

const isolation = {
  sourceAgentId: 'codex',
  folder: 'work',
  shown: [
    { path: 'shared', directOnly: false },
    { path: 'package.json', directOnly: true, file: true },
  ],
}
let dir: string
let read: (path: string) => Promise<Response>

beforeEach(async () => {
  dir = await createSandbox()
  await write('.gitignore', 'dist/\n')
  await write('package.json')
  await write('README.md')
  await write('shared/old.ts')
  await write('hidden/a.ts')
  await write('work/index.html')
  await copyShownFolders(dir + '/sandbox', dir + '/isolated/claude/view', isolation)
  updateAgent(dir, 'claude', { isolation })
  const app = createApi(dir)
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  read = async (path) => app.request(path, { headers: { cookie } })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function write(path: string, content = path) {
  return Bun.write(dir + '/sandbox/' + path, content)
}

async function outOfReach(query: Record<string, string>) {
  const response = await read('/conversation/workspace-tree?' + new URLSearchParams(query))
  const { files } = (await response.json()) as { files: WorkspaceFile[] }
  return files
    .filter((file) => file.outOfReach)
    .map(({ path }) => path)
    .sort()
}

test('the file list marks what an isolated agent cannot see', async () => {
  await write('shared/new.ts')
  await write('work/new.css')
  await write('work/.env')
  await write('work/dist/out.js')
  await write('dist/out.js')
  expect(await outOfReach({ agentId: 'claude' })).toEqual([
    '.gitignore',
    'README.md',
    'dist',
    'hidden/a.ts',
    'shared/new.ts',
    'work/.env',
  ])
  expect(await outOfReach({ agentId: 'claude', path: 'dist/' })).toEqual(['dist/out.js'])
  expect(await outOfReach({ agentId: 'claude', path: 'work/dist/' })).toEqual([])
  expect(await outOfReach({ agentId: 'codex' })).toEqual([])
  expect(await outOfReach({ projectId: 'sandbox', worktreeId: 'main' })).toEqual([])
})

test('a shared file that later became a folder does not break the lists', async () => {
  rmSync(dir + '/sandbox/package.json')
  await write('package.json/nested.ts')
  addFavoritePath(dir, 'sandbox', 'package.json/nested.ts')
  expect(await outOfReach({ agentId: 'claude' })).toContain('package.json/nested.ts')
  const [project] = await (await read('/projects')).json()
  const { favoritePathsOutOfReach } = project.agents.find(
    (agent: { id: string }) => agent.id === 'claude',
  )
  expect(favoritePathsOutOfReach).toEqual(['package.json/nested.ts'])
})

test('an isolated agent reports the favorite paths that it cannot see', async () => {
  await write('work/.env/local.ts')
  for (const path of ['shared/', 'hidden/', 'package.json', 'README.md', 'work/', 'work/.env/'])
    addFavoritePath(dir, 'sandbox', path)
  const [project] = await (await read('/projects')).json()
  const agents = Object.fromEntries(
    project.agents.map((agent: { id: string; favoritePathsOutOfReach?: string[] }) => [
      agent.id,
      agent.favoritePathsOutOfReach,
    ]),
  )
  expect(agents).toEqual({ claude: ['hidden/', 'README.md', 'work/.env/'] })
  expect(savedAgents(dir).some((agent) => 'favoritePathsOutOfReach' in agent)).toBe(false)
})
