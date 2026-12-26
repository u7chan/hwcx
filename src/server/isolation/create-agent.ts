import { mkdirSync, realpathSync, rmSync } from 'node:fs'
import { lstat, mkdir } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import {
  isInsideFolder,
  maxTaskLength,
  type NewIsolatedAgent,
  type ShownFolder,
} from '../../shared/isolation'
import type { Agent } from '../../shared/project'
import { newAgentId, savedAgents } from '../projects/agents'
import type { NewAgentSettings } from '../projects/launch'
import { copyShownFolders, findWithheld, isWithheld } from './folders'
import { IsolationError } from './isolation-error'
import { isolatedDir } from './paths'

const maxShownFolders = 1000
const maxNameLength = 64

function isFolderPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !/[\p{Cc}:\\]/u.test(value) &&
    value.split('/').every((name) => name && name !== '.' && name !== '..') &&
    !isWithheld(value)
  )
}

function isShownFolder(value: unknown): value is ShownFolder {
  const { path, directOnly } = (value ?? {}) as Partial<ShownFolder>
  return typeof directOnly === 'boolean' && (path === '' || isFolderPath(path))
}

export function parseNewIsolatedAgent(body: NewIsolatedAgent): NewIsolatedAgent | undefined {
  const { provider, model, effort, folder, createsFolder, shown, task } = body ?? {}
  const valid =
    provider === 'claude' &&
    isFolderPath(folder) &&
    typeof createsFolder === 'boolean' &&
    Array.isArray(shown) &&
    shown.length <= maxShownFolders &&
    shown.every(isShownFolder) &&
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
    task: task.trim(),
  }
}

async function requireRealFolder(root: string, folder: string) {
  const path = folder ? root + '/' + folder : root
  const entry = await lstat(path).catch(() => null)
  if (!entry?.isDirectory() || realpathSync(path) !== path)
    throw new IsolationError(`${folder || basename(root)} をフォルダーとして開けません`)
}

async function prepareFolder(root: string, { folder, createsFolder }: NewIsolatedAgent) {
  if (!createsFolder) return requireRealFolder(root, folder)
  const parent = dirname(folder)
  await requireRealFolder(root, parent === '.' ? '' : parent)
  try {
    await mkdir(root + '/' + folder)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    throw new IsolationError(`${folder} はすでにあります。別の名前にしてください`)
  }
}

function requireUnusedFolder(dir: string, source: Agent & { projectId: string }, folder: string) {
  const used = savedAgents(dir).some(
    ({ projectId, worktreeId, isolation }) =>
      projectId === source.projectId &&
      worktreeId === source.worktreeId &&
      isolation &&
      (isInsideFolder(isolation.folder, folder) || isInsideFolder(folder, isolation.folder)),
  )
  if (used) throw new IsolationError(`${folder} は、ほかの隔離エージェントが編集しています`)
}

export async function prepareIsolatedAgent(
  dir: string,
  source: Agent & { projectId: string },
  root: string,
  request: NewIsolatedAgent,
): Promise<{ id: string; settings: NewAgentSettings }> {
  const { provider, model, effort, folder, shown, task } = request
  requireUnusedFolder(dir, source, folder)
  await prepareFolder(root, request)
  const id = newAgentId(dir)
  const agentDir = isolatedDir(dir, id)
  try {
    mkdirSync(agentDir, { recursive: true, mode: 0o700 })
    await copyShownFolders(root, agentDir + '/view', { folder, shown })
    const masked = await findWithheld(root, folder)
    return {
      id,
      settings: {
        name: basename(folder).slice(0, maxNameLength),
        provider,
        model,
        effort,
        permissionMode: 'bypass',
        worktreeId: source.worktreeId,
        isolation: {
          sourceAgentId: source.id,
          folder,
          shown,
          ...(masked.length ? { masked } : {}),
          ...(task ? { unsentTask: task } : {}),
        },
      },
    }
  } catch (error) {
    rmSync(agentDir, { recursive: true, force: true })
    throw error
  }
}
