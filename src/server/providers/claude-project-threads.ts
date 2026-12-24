import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { worktrees } from '../projects/repositories'
import { claudeLogsDir, listThreadsIn, logFolderName, namesIn } from './claude'
import { completeRecords } from './records'

export const maxProjectThreads = 100
const createdWorktreeSuffix = /^-hwcx-[0-9a-f]{8}$/

async function projectFolders(cwd: string, logsDir: string) {
  const registered = worktrees(cwd)
  const folders = registered.map(({ path }) => path)
  const main = registered.find(({ id }) => id === 'main')
  if (!main) return folders
  const mainLogFolder = logFolderName(main.path)
  const removed = (await namesIn(logsDir))
    .filter((name) => name.startsWith(mainLogFolder))
    .map((name) => name.slice(mainLogFolder.length))
    .filter((suffix) => createdWorktreeSuffix.test(suffix))
    .map((suffix) => main.path + suffix)
    .filter((path) => !folders.includes(path) && !existsSync(path))
  return [...folders, ...removed]
}

async function findProjectThreads(cwd: string, logsDir: string) {
  const folders = await projectFolders(cwd, logsDir)
  const found = await Promise.all(
    folders.map(async (folder) => {
      const threads = await listThreadsIn(logsDir + '/' + logFolderName(folder), folder)
      return threads.map((thread) => ({ thread, folder }))
    }),
  )
  return found
    .flat()
    .sort((a, b) => b.thread.updatedAt - a.thread.updatedAt)
    .slice(0, maxProjectThreads)
}

export async function listClaudeProjectThreads(cwd: string, logsDir = claudeLogsDir) {
  const found = await findProjectThreads(cwd, logsDir)
  return found.map(({ thread, folder }) =>
    folder === cwd ? thread : { ...thread, otherWorktree: basename(folder) },
  )
}

export async function copyClaudeProjectThread(id: string, cwd: string, logsDir = claudeLogsDir) {
  const source = (await findProjectThreads(cwd, logsDir)).find(({ thread }) => thread.id === id)
  if (!source) return
  const content = await Bun.file(`${logsDir}/${logFolderName(source.folder)}/${id}.jsonl`).text()
  const copiedId = crypto.randomUUID()
  const lines = Array.from(completeRecords(content), (row) => {
    if (row.sessionId === id) row.sessionId = copiedId
    if (row.cwd) row.cwd = cwd
    return JSON.stringify(row) + '\n'
  })
  const target = logsDir + '/' + logFolderName(cwd)
  const copy = target + '/' + copiedId + '.jsonl'
  await mkdir(target, { recursive: true, mode: 0o700 })
  try {
    await writeFile(copy, lines.join(''), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    await rm(copy, { force: true })
    throw error
  }
  return copiedId
}
