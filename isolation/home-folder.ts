import { lstat, mkdir, rm } from 'node:fs/promises'
import { dirname } from 'node:path'

async function makeRealFolder(folder: string) {
  if ((await lstat(folder).catch(() => null))?.isDirectory()) return
  await rm(folder, { force: true })
  await mkdir(folder)
}

export async function replaceInHome(
  home: string,
  path: string,
  create: (target: string) => Promise<unknown>,
) {
  let folder = home
  for (const name of dirname(path).split('/')) {
    folder += '/' + name
    await makeRealFolder(folder)
  }
  const target = home + '/' + path
  await rm(target, { recursive: true, force: true })
  await create(target)
}
