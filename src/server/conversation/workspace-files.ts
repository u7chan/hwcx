import { realpath, stat } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'

export function localPath(reference: string) {
  if (!reference.startsWith('file://')) return reference
  try {
    return decodeURIComponent(reference.slice('file://'.length))
  } catch {
    return reference
  }
}

export async function workspaceFile(cwd: string, path: string, extensions: RegExp) {
  try {
    const root = await realpath(cwd)
    const file = await realpath(resolve(root, path))
    if (!file.startsWith(root + sep) || !extensions.test(file)) return null
    const info = await stat(file)
    return info.isFile() ? { file, path: relative(root, file), version: info.mtimeMs } : null
  } catch {
    return null
  }
}
