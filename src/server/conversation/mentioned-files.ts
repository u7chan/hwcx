import { isAbsolute } from 'node:path'
import type { Target } from '../projects/agents'
import { imageExtensionPattern } from './attachments'
import { generatedImageFile, generatedImageUrl } from './generated-images'
import type { Message } from './history'
import { workspacePage } from './page-previews'
import { localPath, workspaceFile } from './workspace-files'

const filePathPattern = /[^\s`"'<>()[\]「」、。]+\.(?:png|jpe?g|webp|gif|html?)(?![\w-]|\.\w)/gi

async function mentionedImageUrl({ id, cli, cwd }: Target, path: string) {
  const [name = '', threadId = ''] = path.split('/').reverse()
  const generated = generatedImageFile(cli, threadId, name)
  if (generated?.name === path)
    return (await generated.exists()) ? generatedImageUrl(cli, threadId, name) : undefined
  const image = await workspaceFile(cwd, path, imageExtensionPattern)
  if (!image) return
  const query = new URLSearchParams({
    agentId: id,
    path: image.path,
    version: String(image.version),
  })
  return `/api/conversation/workspace-images?${query}`
}

function found(values: (string | undefined)[]) {
  return [...new Set(values.filter((value) => value !== undefined))]
}

export async function withMentionedFiles(agent: Target, message: Message): Promise<Message> {
  if (message.role !== 'assistant') return message
  const paths = (message.text.match(filePathPattern) ?? []).map(localPath)
  const imagePaths =
    agent.cli === 'claude' ? [] : paths.filter((path) => message.images || isAbsolute(path))
  const [images, pages] = await Promise.all([
    Promise.all(imagePaths.map((path) => mentionedImageUrl(agent, path))).then(found),
    Promise.all(paths.map(async (path) => (await workspacePage(agent.cwd, path))?.path)).then(
      found,
    ),
  ])
  return {
    ...message,
    ...(images.length ? { images } : {}),
    ...(pages.length ? { pages } : {}),
  }
}
