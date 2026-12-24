import { realpath, stat } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import { hasDotName, isHidden, isWithheld } from './workspace-tree'

export function localPath(reference: string) {
  if (!reference.startsWith('file://')) return reference
  try {
    return decodeURIComponent(reference.slice('file://'.length))
  } catch {
    return reference
  }
}

export async function workspaceFile(
  cwd: string,
  path: string,
  extensions: RegExp,
  temporaryPaths?: ReadonlySet<string>,
) {
  try {
    const root = await realpath(cwd)
    const temporary = path.startsWith('/tmp/') && !path.startsWith(root + sep)
    if (
      temporary &&
      (!temporaryPaths?.has(path) || path.split('/').some((part) => part.startsWith('.')))
    )
      return null
    const file = await realpath(resolve(root, path))
    if (!extensions.test(file)) return null
    if (temporary ? file !== path : !file.startsWith(root + sep)) return null
    const info = await stat(file)
    return info.isFile()
      ? {
          file,
          path: temporary ? file : relative(root, file),
          size: info.size,
          version: info.mtimeMs,
        }
      : null
  } catch {
    return null
  }
}

export async function visibleWorkspaceFile(
  cwd: string,
  path: string,
  extensions: RegExp,
  temporaryPaths?: ReadonlySet<string>,
) {
  const found = await workspaceFile(cwd, path, extensions, temporaryPaths)
  if (!found || isHidden(found.path)) return null
  return hasDotName(found.path) && isWithheld(cwd, found.path) ? null : found
}
