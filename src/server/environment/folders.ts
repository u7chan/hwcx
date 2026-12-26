import { dirname, join } from 'node:path'
import type { EnvironmentFolder } from '../../shared/environment'
import { envExampleNames } from '../../shared/env-file'
import { exampleKeys } from '../conversation/env-file'
import { gitRecords } from '../conversation/workspace-tree'
import { registeredProject } from '../projects/registry'

const appFileNames = new Set([
  'package.json',
  'deno.json',
  'pyproject.toml',
  'requirements.txt',
  'go.mod',
  'Cargo.toml',
  'Gemfile',
  'composer.json',
  'Dockerfile',
  'compose.yaml',
  'compose.yml',
  'docker-compose.yaml',
  'docker-compose.yml',
  ...envExampleNames,
])

const root = '.'

function withParents(folder: string): string[] {
  return folder === root ? [root] : [folder, ...withParents(dirname(folder))]
}

async function appFolders(worktree: string) {
  const files = await gitRecords(
    worktree,
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
  ).catch(() => [])
  return files
    .filter((file) => appFileNames.has(file.slice(file.lastIndexOf('/') + 1)))
    .flatMap((file) => withParents(dirname(file)))
}

export async function environmentFolders(dir: string, projectId: string) {
  const project = registeredProject(dir, projectId)
  if (!project) return
  const worktrees = project.worktrees.filter((tree) => tree.available).map((tree) => tree.path)
  const found = await Promise.all(worktrees.map(appFolders))
  const folders = [...new Set([root, ...found.flat()])].toSorted()
  return Promise.all(
    folders.map(async (folder): Promise<EnvironmentFolder> => {
      const keys = await Promise.all(worktrees.map((tree) => exampleKeys(join(tree, folder))))
      return { path: folder === root ? '' : folder, exampleKeys: [...new Set(keys.flat())] }
    }),
  )
}
