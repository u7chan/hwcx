import { lstatSync } from 'node:fs'
import { isInsideFolder, type Isolation } from '../../shared/isolation'
import { isWithheld } from './folders'

export function isOutOfReach(
  { dir, folder }: Pick<Isolation, 'folder'> & { dir: string },
  pathOrFolder: string,
) {
  const path = pathOrFolder.replace(/\/$/, '')
  if (isWithheld(path)) return true
  if (isInsideFolder(path, folder)) return false
  return !lstatSync(dir + '/view/' + path, { throwIfNoEntry: false })
}
