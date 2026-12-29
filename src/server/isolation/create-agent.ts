import { mkdirSync, rmSync } from 'node:fs'
import { mkdir, rmdir } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import {
  isInsideFolder,
  isIsolatedProvider,
  isRegisteredAs,
  maxTaskLength,
  type GivenTools,
  type NewIsolatedAgent,
  type ShownFolder,
} from '../../shared/isolation'
import type { Agent } from '../../shared/project'
import { readRemoteMcp } from '../mcp/remote-registry'
import { newAgentId, savedAgents } from '../projects/agents'
import type { Launch, NewAgentSettings } from '../projects/launch'
import { shortLine } from './capability-prompt'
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
  const { path, directOnly, file } = (value ?? {}) as Partial<ShownFolder>
  if (file !== undefined)
    return (
      file === true &&
      directOnly === true &&
      typeof path === 'string' &&
      !!path &&
      !path.includes('/') &&
      path !== '.' &&
      path !== '..' &&
      !isWithheld(path)
    )
  return typeof directOnly === 'boolean' && (path === '' || isFolderPath(path))
}

function isGivenTools(value: unknown): value is GivenTools {
  const { server, url, tools, descriptions = {} } = (value ?? {}) as Partial<GivenTools>
  return (
    typeof server === 'string' &&
    typeof url === 'string' &&
    Array.isArray(tools) &&
    tools.length > 0 &&
    tools.length <= maxTools &&
    tools.every((tool) => typeof tool === 'string' && tool) &&
    typeof descriptions === 'object' &&
    descriptions !== null &&
    Object.values(descriptions).every((description) => typeof description === 'string')
  )
}

function toSavedTools({ server, url, tools, descriptions = {} }: GivenTools): GivenTools {
  const chosen = Object.entries(descriptions).flatMap(([name, description]) => {
    const line = shortLine(description)
    return tools.includes(name) && line ? [[name, line]] : []
  })
  return {
    server,
    url,
    tools,
    ...(chosen.length ? { descriptions: Object.fromEntries(chosen) } : {}),
  }
}

export function parseNewIsolatedAgent(body: NewIsolatedAgent): NewIsolatedAgent | undefined {
  const {
    provider,
    model,
    effort,
    folder,
    createsFolder,
    agentCreatesFolder,
    shown,
    tools = [],
    browserDisabled,
    task,
  } = body ?? {}
  const valid =
    isIsolatedProvider(provider) &&
    (agentCreatesFolder === true
      ? folder === '' && !createsFolder
      : (agentCreatesFolder === undefined || agentCreatesFolder === false) &&
        isFolderPath(folder)) &&
    typeof createsFolder === 'boolean' &&
    Array.isArray(shown) &&
    shown.length <= maxShownFolders &&
    shown.every(isShownFolder) &&
    Array.isArray(tools) &&
    tools.length <= maxToolServers &&
    tools.every(isGivenTools) &&
    new Set(tools.map(({ server }) => server)).size === tools.length &&
    (browserDisabled === undefined || typeof browserDisabled === 'boolean') &&
    typeof task === 'string' &&
    task.length <= maxTaskLength
  if (!valid) return
  return {
    provider,
    model,
    effort,
    folder,
    createsFolder,
    ...(agentCreatesFolder ? { agentCreatesFolder } : {}),
    shown: shown.map(({ path, directOnly, file }) => ({
      path,
      directOnly,
      ...(file ? { file } : {}),
    })),
    tools: tools.map(toSavedTools),
    ...(browserDisabled ? { browserDisabled } : {}),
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

function requireRegistered(dir: string, tools: GivenTools[]) {
  const registered = readRemoteMcp(dir)
  const changed = tools.find((item) => !registered.some((server) => isRegisteredAs(server, item)))
  if (changed)
    throw new IsolationError(
      `${changed.server} の登録が変わったか、無効です。ツールを選び直してください`,
    )
}

async function prepareAgent(
  dir: string,
  { agent, root }: Source,
  request: NewIsolatedAgent,
): Promise<{ id: string; settings: NewAgentSettings }> {
  const { provider, model, effort, folder, shown, tools, task } = request
  requireRegistered(dir, tools)
  await prepareFolder(root, request)
  const id = newAgentId(dir)
  const agentDir = isolatedDir(dir, id)
  try {
    mkdirSync(agentDir, { recursive: true, mode: 0o700 })
    await copyShownFolders(root, agentDir + '/view', { folder, shown })
  } catch (error) {
    if (request.agentCreatesFolder) await rmdir(root + '/' + folder).catch(() => undefined)
    rmSync(agentDir, { recursive: true, force: true })
    throw error
  }
  return {
    id,
    settings: {
      name: request.agentCreatesFolder
        ? '新規コンテンツ'
        : basename(folder).slice(0, maxNameLength),
      provider,
      model,
      effort,
      permissionMode: 'bypass',
      worktreeId: agent.worktreeId,
      isolation: {
        sourceAgentId: agent.id,
        ...(request.agentCreatesFolder ? { agentCreatesFolder: true } : {}),
        folder,
        shown,
        ...(tools.length ? { tools } : {}),
        ...(request.browserDisabled ? { browserDisabled: true } : {}),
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
  if (request.agentCreatesFolder)
    request = { ...request, createsFolder: true, folder: '.hwcx-' + crypto.randomUUID() }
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
