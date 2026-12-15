import { isAbsolute } from 'node:path'
import type { Target } from '../projects/agents'
import { imageExtensionPattern } from './attachments'
import { generatedImageFile, generatedImageUrl } from './generated-images'
import type { Message } from './history'
import { linkedFile } from './linked-files'
import { localPath, workspaceFile } from './workspace-files'

const filePathPattern =
  /[^\s`"'<>()[\]「」、。]+\.(?:png|jpe?g|webp|gif|html?|md|txt|csv|json|ya?ml|log|zip|xlsx|docx|pptx|pdf)(?![\w-]|\.\w)/gi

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

export async function withMentionedFiles(agent: Target, message: Message): Promise<Message> {
  if (message.role !== 'assistant') return message
  const paths = (message.text.match(filePathPattern) ?? []).map(localPath)
  const imagePaths =
    agent.cli === 'claude' ? [] : paths.filter((path) => message.images || isAbsolute(path))
  const [urls, files] = await Promise.all([
    Promise.all(imagePaths.map((path) => mentionedImageUrl(agent, path))),
    Promise.all(paths.map((path) => linkedFile(agent.cwd, path))),
  ])
  const images = [...new Set(urls.filter((url) => url !== undefined))]
  const links = [
    ...new Map(files.filter((file) => file !== null).map((file) => [file.path, file])).values(),
  ]
  return {
    ...message,
    ...(images.length ? { images } : {}),
    ...(links.length ? { links } : {}),
  }
}
