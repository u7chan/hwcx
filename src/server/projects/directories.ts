import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { registeredPaths } from './registry'
import { gitSync, originUrl, repositoryRoot } from './repositories'

export function homeDirectory(input: string, home = homedir()) {
  try {
    const root = realpathSync(home)
    const path = realpathSync(input || root)
    if ((path === root || path.startsWith(root + sep)) && statSync(path).isDirectory())
      return { path, root }
  } catch {
    return
  }
}

export function isInitializable(path: string, root: string) {
  return path !== root && !gitSync(path, 'rev-parse', '--git-dir').success
}

export function browse(dir: string, input: string, home = homedir()) {
  const current = homeDirectory(input, home)
  if (!current) return
  const { path, root } = current
  const registered = new Set(registeredPaths(dir))
  function status(path: string): 'folder' | 'remote' | 'git' | 'registered' {
    if (!existsSync(join(path, '.git'))) return 'folder'
    const repo = repositoryRoot(path)
    if (!repo) return 'folder'
    if (registered.has(repo)) return 'registered'
    return originUrl(repo) ? 'remote' : 'git'
  }
  try {
    const entries = readdirSync(path, { withFileTypes: true })
      .filter((item) => item.isDirectory() && item.name !== '.git')
      .map(({ name }) => ({ name, status: status(join(path, name)) }))
      .sort(
        (a, b) =>
          Number(a.name.startsWith('.')) - Number(b.name.startsWith('.')) ||
          a.name.localeCompare(b.name, 'ja'),
      )
    const current = status(path)
    return {
      root,
      path,
      status: current,
      initializable: current === 'folder' && isInitializable(path, root),
      entries,
    }
  } catch {
    return
  }
}
