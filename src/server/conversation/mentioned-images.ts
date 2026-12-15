import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { Target } from '../projects/agents'
import { imageExtensionPattern } from './attachments'
import { generatedImageFile, generatedImageUrl } from './generated-images'
import type { Message } from './history'

const imagePathPattern = /[^\s`"'<>()[\]「」、。]+\.(?:png|jpe?g|webp|gif)(?![\w-]|\.\w)/gi

function mentionedPaths(text: string) {
  return (text.match(imagePathPattern) ?? []).map((path) => {
    if (!path.startsWith('file://')) return path
    try {
      return decodeURIComponent(path.slice('file://'.length))
    } catch {
      return path
    }
  })
}

export async function workspaceImage(cwd: string, path: string) {
  try {
    const root = await realpath(cwd)
    const file = await realpath(resolve(root, path))
    if (!file.startsWith(root + sep) || !imageExtensionPattern.test(file)) return null
    const info = await stat(file)
    return info.isFile() ? { file, path: relative(root, file), version: info.mtimeMs } : null
  } catch {
    return null
  }
}

async function mentionedImageUrl({ id, cli, cwd }: Target, path: string) {
  const [name = '', threadId = ''] = path.split('/').reverse()
  const generated = generatedImageFile(cli, threadId, name)
  if (generated?.name === path)
    return (await generated.exists()) ? generatedImageUrl(cli, threadId, name) : undefined
  const image = await workspaceImage(cwd, path)
  if (!image) return
  const query = new URLSearchParams({
    agentId: id,
    path: image.path,
    version: String(image.version),
  })
  return `/api/conversation/workspace-images?${query}`
}

export async function preferMentionedImages(agent: Target, message: Message): Promise<Message> {
  if (message.role !== 'assistant' || agent.cli === 'claude') return message
  const paths = mentionedPaths(message.text).filter((path) => message.images || isAbsolute(path))
  const urls = await Promise.all(paths.map((path) => mentionedImageUrl(agent, path)))
  const images = [...new Set(urls.filter((url) => url !== undefined))]
  return images.length ? { ...message, images } : message
}
