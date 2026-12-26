import { mkdirSync, rmSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import {
  isInsideFolder,
  isIsolatedProvider,
  maxTaskLength,
  type GivenTools,
  type NewIsolatedAgent,
  type ShownFolder,
  type UsableTools,
} from '../../shared/isolation'
import type { Agent } from '../../shared/project'
import { readRemoteMcp } from '../mcp/remote-registry'
import { newAgentId, savedAgents } from '../projects/agents'
import type { Launch, NewAgentSettings } from '../projects/launch'
import { copyShownFolders, isWithheld, requireRealFolder } from './folders'
import { IsolationError } from './isolation-error'
import { isolatedDir } from './paths'

const maxShownFolders = 1000
const maxNameLength = 64
const maxToolServers = 100
const maxTools = 1000
const preparingFolders = new Set<{ root: string; folder: string }>()

type Source = { agent: Agent & { projectId: string }; root: string }

function isFolderPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !/[\p{Cc}\\]/u.test(value) &&
    value.split('/').every((name) => name && name !== '.' && name !== '..') &&
    !isWithheld(value)
  )
}

function isShownFolder(value: unknown): value is ShownFolder {
  const { path, directOnly } = (value ?? {}) as Partial<ShownFolder>
  return typeof directOnly === 'boolean' && (path === '' || isFolderPath(path))
}

function isUsableTools(value: unknown): value is UsableTools {
  const { server, tools } = (value ?? {}) as Partial<UsableTools>
  return (
    typeof server === 'string' &&
    Array.isArray(tools) &&
    tools.length > 0 &&
    tools.length <= maxTools &&
    tools.every((tool) => typeof tool === 'string' && tool)
  )
}

export function parseNewIsolatedAgent(body: NewIsolatedAgent): NewIsolatedAgent | undefined {
  const { provider, model, effort, folder, createsFolder, shown, tools = [], task } = body ?? {}
  const valid =
    isIsolatedProvider(provider) &&
    isFolderPath(folder) &&
    typeof createsFolder === 'boolean' &&
    Array.isArray(shown) &&
    shown.length <= maxShownFolders &&
    shown.every(isShownFolder) &&
    Array.isArray(tools) &&
    tools.length <= maxToolServers &&
    tools.every(isUsableTools) &&
    new Set(tools.map(({ server }) => server)).size === tools.length &&
    typeof task === 'string' &&
    task.length <= maxTaskLength
  if (!valid) return
  return {
    provider,
    model,
    effort,
    folder,
    createsFolder,
    shown: shown.map(({ path, directOnly }) => ({ path, directOnly })),
    tools: tools.map(({ server, tools: names }) => ({ server, tools: names })),
    task: task.trim(),
  }
}

async function prepareFolder(root: string, { folder, createsFolder }: NewIsolatedAgent) {
  if (!createsFolder) {
    await requireRealFolder(root, folder)
    return
  }
  const parent = dirname(folder)
  await requireRealFolder(root, parent === '.' ? '' : parent)
  try {
    await mkdir(root + '/' + folder)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    throw new IsolationError(`${folder} はすでにあります。別の名前にしてください`)
  }
}

function requireUnusedFolder(dir: string, { agent, root }: Source, folder: string) {
  const edited = savedAgents(dir).flatMap(({ projectId, worktreeId, isolation }) =>
    isolation && projectId === agent.projectId && worktreeId === agent.worktreeId
      ? isolation.folder
      : [],
  )
  const preparing = [...preparingFolders].flatMap((item) => (item.root === root ? item.folder : []))
  const used = [...edited, ...preparing].some(
    (other) => isInsideFolder(other, folder) || isInsideFolder(folder, other),
  )
  if (used) throw new IsolationError(`${folder} は、ほかの隔離エージェントが編集しています`)
}

function giveTools(dir: string, tools: UsableTools[]): GivenTools[] {
  const registered = readRemoteMcp(dir)
  return tools.map((item) => {
    const server = registered.find(({ name, enabled }) => enabled && name === item.server)
    if (!server) throw new IsolationError(`${item.server} は使えません。ツールを選び直してください`)
    return { ...item, url: server.url }
  })
}

async function prepareAgent(
  dir: string,
  { agent, root }: Source,
  request: NewIsolatedAgent,
): Promise<{ id: string; settings: NewAgentSettings }> {
  const { provider, model, effort, folder, shown, task } = request
  const tools = giveTools(dir, request.tools)
  await prepareFolder(root, request)
  const id = newAgentId(dir)
  const agentDir = isolatedDir(dir, id)
  try {
    mkdirSync(agentDir, { recursive: true, mode: 0o700 })
    await copyShownFolders(root, agentDir + '/view', { folder, shown })
  } catch (error) {
    rmSync(agentDir, { recursive: true, force: true })
    throw error
  }
  return {
    id,
    settings: {
      name: basename(folder).slice(0, maxNameLength),
      provider,
      model,
      effort,
      permissionMode: 'bypass',
      worktreeId: agent.worktreeId,
      isolation: {
        sourceAgentId: agent.id,
        folder,
        shown,
        ...(tools.length ? { tools } : {}),
        ...(task ? { unsentTask: task } : {}),
      },
    },
  }
}

export async function createIsolatedAgent(
  dir: string,
  source: Source,
  request: NewIsolatedAgent,
  launch: Launch,
) {
  const { agent, root } = source
  requireUnusedFolder(dir, source, request.folder)
  const preparing = { root, folder: request.folder }
  preparingFolders.add(preparing)
  try {
    const { id, settings } = await prepareAgent(dir, source, request)
    return { agent: { ...settings, id }, started: launch(agent.projectId, settings, id) }
  } finally {
    preparingFolders.delete(preparing)
  }
}
