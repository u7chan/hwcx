import { constants } from 'node:fs'
import { open, readlink, type FileHandle } from 'node:fs/promises'

const missingCodes = ['ENOENT', 'ENOTDIR']
const linkOrSocketCodes = ['ELOOP', 'ENXIO']

function undefinedIf(codes: string[]) {
  return (error: NodeJS.ErrnoException) => {
    if (!codes.includes(error.code!)) throw error
    return undefined
  }
}

export const undefinedIfMissing = undefinedIf(missingCodes)

export function openedPath({ fd }: FileHandle) {
  return `/proc/self/fd/${fd}`
}

export async function openRealFile(path: string) {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  const file = await open(path, flags).catch(undefinedIf([...missingCodes, ...linkOrSocketCodes]))
  if (!file) return
  const isReal = (await file.stat()).isFile() && (await readlink(openedPath(file))) === path
  if (isReal) return file
  await file.close()
}
