import { join } from 'node:path'
import { authDir } from '../auth/credentials'
import { withHomeFile } from '../isolation/home-files'
import { homeInside, isolatedDir, isolatedHome } from '../isolation/paths'
import type { Target } from '../projects/agents'
import { agyFolder, agyHome, codexHome } from '../providers/cli-homes'
import { uuidPattern } from '../uuid'

const namePattern = /^[\w-]+\.(?:png|jpe?g|webp|gif)$/
const folders = new Map([
  ['codex', codexHome + '/generated_images'],
  ['agy', agyHome + '/brain'],
])
const isolatedAgySource = /^agy-([a-f0-9]{24})$/

export function isolatedAgyImages(agentId: string) {
  return 'agy-' + agentId
}

function imageFolder(source: string, dir: string) {
  const agentId = isolatedAgySource.exec(source)?.[1]
  if (!agentId) return folders.get(source)
  return [isolatedHome(isolatedDir(dir, agentId)), agyFolder, 'brain'].join('/')
}

export function generatedImageFile(source: string, threadId: string, name: string, dir = authDir) {
  const folder = imageFolder(source, dir)
  if (!folder || !uuidPattern.test(threadId) || !namePattern.test(name)) return null
  return Bun.file(join(folder, threadId, name))
}

export async function readGeneratedImage(...image: Parameters<typeof generatedImageFile>) {
  const file = generatedImageFile(...image)
  return (
    file &&
    withHomeFile(
      file.name!,
      async (opened) => new Blob([await Bun.file(opened).arrayBuffer()], { type: file.type }),
    )
  )
}

export function generatedImageUrl(source: string, threadId: string, name: string) {
  if (!generatedImageFile(source, threadId, name)) return
  return `/api/conversation/generated-images/${source}/${threadId}/${name}`
}

export function generatedImageAt(path: string, { id, cli, isolation }: Target) {
  if (isolation && cli !== 'agy') return
  const [name = '', threadId = ''] = path.split('/').reverse()
  const isIsolatedAgy = cli === 'agy' && !!isolation
  const source = isIsolatedAgy ? isolatedAgyImages(id) : cli
  const file = generatedImageFile(source, threadId, name)
  const pathSeenByCli = isIsolatedAgy
    ? [homeInside, agyFolder, 'brain', threadId, name].join('/')
    : file?.name
  if (file && path === pathSeenByCli)
    return { file, url: generatedImageUrl(source, threadId, name) }
}
