import { registeredProjectId } from '../projects/registry'
import { gitSync, repositoryRoot } from '../projects/repositories'
import { type StoredVariable, storedVariables } from './variables'

function locate(dir: string, cwd: string) {
  const git = gitSync(cwd, 'rev-parse', '--show-toplevel', '--show-prefix')
  const [top = '', prefix = ''] = git.stdout.toString().split('\n')
  const root = git.success && repositoryRoot(top)
  const projectId = root && registeredProjectId(dir, root)
  return projectId ? { projectId, prefix } : undefined
}

function precedence({ projectId, folder }: StoredVariable) {
  return projectId ? folder.length : -1
}

export function variablesAt(dir: string, cwd: string) {
  const location = locate(dir, cwd)
  const applicable = storedVariables(dir).filter(
    ({ projectId, folder }) =>
      !projectId ||
      (projectId === location?.projectId && (!folder || location.prefix.startsWith(folder + '/'))),
  )
  const strongestLast = applicable.toSorted((a, b) => precedence(a) - precedence(b))
  return [...new Map(strongestLast.map((variable) => [variable.key, variable])).values()]
}
