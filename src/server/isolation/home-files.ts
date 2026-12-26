import { copyFile, open, realpath } from 'node:fs/promises'
import { openedPath, openRealFile, undefinedIfMissing } from './real-file'

const outermostIsolatedHome = /^.*?\/isolated\/[a-f0-9]{24}\/home(?=\/)/s

function isolatedHomeOf(path: string) {
  return outermostIsolatedHome.exec(path)?.[0]
}

export function isInIsolatedHome(path: string) {
  return isolatedHomeOf(path) !== undefined
}

async function openHomeFile(path: string) {
  const home = isolatedHomeOf(path)
  if (!home) return open(path).catch(undefinedIfMissing)
  const realHome = await realpath(home).catch(undefinedIfMissing)
  return realHome && openRealFile(realHome + path.slice(home.length))
}

export async function withHomeFile<T>(path: string, use: (openedPath: string) => Promise<T>) {
  const file = await openHomeFile(path)
  if (!file) return
  try {
    return await use(openedPath(file))
  } finally {
    await file.close()
  }
}

export function readHomeFile(path: string) {
  return withHomeFile(path, (opened) => Bun.file(opened).text())
}

export async function readHomeJson(path: string) {
  try {
    return JSON.parse((await readHomeFile(path)) ?? 'null')
  } catch {
    return null
  }
}

export async function copyHomeFile(path: string, to: string) {
  const copied = await withHomeFile(path, async (opened) => {
    await copyFile(opened, to)
    return true
  })
  return !!copied
}
