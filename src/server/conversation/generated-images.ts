import { homedir } from 'node:os'
import { join } from 'node:path'
import { uuidPattern } from '../uuid'

const namePattern = /^[\w-]+\.(?:png|jpe?g|webp|gif)$/
const codexHome = process.env.CODEX_HOME || homedir() + '/.codex'
const folders = new Map([
  ['codex', codexHome + '/generated_images'],
  ['agy', homedir() + '/.gemini/antigravity-cli/brain'],
])

export function generatedImageFile(cli: string, threadId: string, name: string) {
  const folder = folders.get(cli)
  if (!folder || !uuidPattern.test(threadId) || !namePattern.test(name)) return null
  return Bun.file(join(folder, threadId, name))
}

export function generatedImageUrl(cli: 'codex' | 'agy', threadId: string, name: string) {
  if (!generatedImageFile(cli, threadId, name)) return
  return `/api/conversation/generated-images/${cli}/${threadId}/${name}`
}
