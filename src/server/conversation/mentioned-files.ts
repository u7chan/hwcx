import { isAbsolute } from 'node:path'
import type { Target } from '../projects/agents'
import { mentionedCommits } from './commits'
import { imageExtensionPattern } from './attachments'
import { generatedImageFile, generatedImageUrl } from './generated-images'
import type { Message } from './history'
import { linkedFile } from './linked-files'
import { localPath, workspaceFile } from './workspace-files'

const filePathPattern =
  /[^\s`"'<>()[\]「」、。：]+\.(?:png|jpe?g|webp|gif|html?|md|txt|csv|json|ya?ml|log|zip|xlsx|docx|pptx|pdf)(?![\w-]|\.\w)/gi

async function mentionedImageUrl(
  { id, cli, cwd }: Target,
  path: string,
  mentioned: ReadonlySet<string>,
  temporaryPaths: Set<string>,
) {
  const [name = '', threadId = ''] = path.split('/').reverse()
  const generated = generatedImageFile(cli, threadId, name)
  if (generated?.name === path)
    return (await generated.exists()) ? generatedImageUrl(cli, threadId, name) : undefined
  const image = await workspaceFile(cwd, path, imageExtensionPattern, mentioned)
  if (!image || (cli === 'claude' && !isAbsolute(image.path))) return
  if (isAbsolute(image.path)) temporaryPaths.add(image.path)
  const query = new URLSearchParams({
    agentId: id,
    path: image.path,
    version: String(image.version),
  })
  return `/api/conversation/workspace-images?${query}`
}

export async function withMentionedFiles(
  agent: Target,
  message: Message,
  temporaryPaths = new Set<string>(),
): Promise<Message> {
  if (message.role !== 'assistant') return message
  const paths = (message.text.match(filePathPattern) ?? []).map(localPath)
  const mentioned = new Set(paths)
  const imagePaths = paths.filter((path) =>
    agent.cli === 'claude' ? path.startsWith('/tmp/') : message.images || isAbsolute(path),
  )
  const [urls, files, commits] = await Promise.all([
    Promise.all(
      imagePaths.map((path) => mentionedImageUrl(agent, path, mentioned, temporaryPaths)),
    ),
    Promise.all(paths.map((path) => linkedFile(agent.cwd, path, mentioned))),
    mentionedCommits(agent.cwd, message.text),
  ])
  const images = [...new Set(urls.filter((url) => url !== undefined))]
  const links = [
    ...new Map(files.filter((file) => file !== null).map((file) => [file.path, file])).values(),
  ]
  for (const link of links) if (isAbsolute(link.path)) temporaryPaths.add(link.path)
  return {
    ...message,
    ...(images.length ? { images } : {}),
    ...(links.length ? { links } : {}),
    ...(commits.length ? { commits } : {}),
  }
}
