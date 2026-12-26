import { copyFile, open, realpath } from 'node:fs/promises'
import { openedPath, openRealFile } from './real-file'

const isolatedHomeFile = /^(.+\/isolated\/[a-f0-9]{24}\/home)(\/.+)$/

export function isInIsolatedHome(path: string) {
  return isolatedHomeFile.test(path)
}

async function openHomeFile(path: string) {
  const [, home, pathInHome] = isolatedHomeFile.exec(path) ?? []
  if (home) {
    const realHome = await realpath(home).catch(() => null)
    return realHome ? openRealFile(realHome + pathInHome) : undefined
  }
  return open(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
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
