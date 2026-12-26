import type { Message } from './history'
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { maxAttachmentBytes, maxAttachments, maxReferences } from '../../shared/attachments'
import { uuidPattern } from '../uuid'
import { unwrapPastedContent } from './pasted-content'

export function attachmentFiles(values: unknown) {
  const files = [values ?? []].flat()
  if (files.length > maxAttachments) return null
  const valid = files.every(
    (file) => file instanceof File && file.size > 0 && file.size <= maxAttachmentBytes,
  )
  return valid ? (files as File[]) : null
}

export function referencedPaths(values: unknown) {
  const paths = [values ?? []].flat()
  if (paths.length > maxReferences) return null
  const valid = paths.every((path) => typeof path === 'string' && path && !/\p{Cc}/u.test(path))
  return valid ? (paths as string[]) : null
}

function listBlock(tag: string, paths: string[]) {
  if (!paths.length) return ''
  return `<${tag}>\n${paths.map((path) => '- ' + path).join('\n')}\n</${tag}>`
}

export function splitListBlock(tag: string, text: string) {
  const start = text.lastIndexOf(`<${tag}>\n`)
  const lines = text.slice(start).split('\n').slice(1, -1)
  if (start < 0 || !text.endsWith(`\n</${tag}>`) || !lines.every((line) => line.startsWith('- ')))
    return { text, paths: [] }
  return { text: text.slice(0, start).trimEnd(), paths: lines.map((line) => line.slice(2)) }
}

function storedName(file: File, index: number) {
  const name = file.name
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}._-]+/gu, '_')
    .replace(/^\.+/, '')
    .slice(-100)
  return `${index + 1}-${name || 'file'}`
}

export async function withAttachments<T extends string>(
  dir: string,
  text: string,
  files: File[],
  references: string[],
  send: (message: string) => Promise<T>,
  isolatedAgentDir?: string,
) {
  const message = (attached: string[]) =>
    [
      text.trim() ? text : '',
      listBlock('referenced_files', references),
      listBlock('attached_files', attached),
    ]
      .filter(Boolean)
      .join('\n\n')
  if (!files.length) return send(references.length ? message([]) : text)
  const batch = crypto.randomUUID()
  const folder = join(dir, 'attachments', batch)
  const isolatedFolder = isolatedAgentDir && join(isolatedAgentDir, 'attachments', batch)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  let sent = false
  try {
    const paths = []
    for (const [index, file] of files.entries()) {
      const path = join(folder, storedName(file, index))
      await writeFile(path, await file.bytes(), { mode: 0o600 })
      paths.push(path)
    }
    if (isolatedFolder) await cp(folder, isolatedFolder, { recursive: true })
    const result = await send(message(paths))
    sent = result === 'sent' || result === 'queued'
    return result
  } finally {
    if (!sent)
      for (const unsent of [folder, isolatedFolder])
        if (unsent) await rm(unsent, { recursive: true, force: true })
  }
}

const legacyImageNamePattern = /^image-[1-4]\.(?:png|jpeg|webp|gif)$/
const storedNamePattern = /^[1-8]-[\p{L}\p{N}._-]+$/u
export const imageExtensionPattern = /\.(?:png|jpe?g|webp|gif)$/i

function isStoredName(name: string) {
  return legacyImageNamePattern.test(name) || storedNamePattern.test(name)
}

export function storedFile(dir: string, batch: string, name: string) {
  if (!uuidPattern.test(batch) || !isStoredName(name)) return null
  return Bun.file(join(dir, 'attachments', batch, name))
}

export function imageFile(dir: string, batch: string, name: string) {
  return imageExtensionPattern.test(name) ? storedFile(dir, batch, name) : null
}

function sentFiles(dir: string, paths: string[]) {
  if (paths.length > maxAttachments) return null
  const prefix = join(dir, 'attachments') + '/'
  const stored = []
  for (const path of paths) {
    if (!path.startsWith(prefix)) return null
    const parts = path.slice(prefix.length).split('/')
    const [batch, name] = parts
    if (parts.length !== 2 || !batch || !name || !uuidPattern.test(batch) || !isStoredName(name))
      return null
    stored.push({ batch, name })
  }
  return stored
}

export function splitAttachments(dir: string, content: string) {
  const attached = splitListBlock('attached_files', content)
  const attachments = sentFiles(dir, attached.paths)
  const { text, paths } = splitListBlock('referenced_files', attachments ? attached.text : content)
  return {
    text,
    ...(attachments?.length ? { attachments } : {}),
    ...(paths.length ? { references: paths } : {}),
  }
}

export function messageAttachments(dir: string, message: Message): Message {
  if (message.role !== 'user') return message
  const { attachments = [], ...content } = splitAttachments(dir, unwrapPastedContent(message.text))
  const images = []
  const files = []
  for (const { batch, name } of attachments) {
    if (imageExtensionPattern.test(name)) images.push(`/api/conversation/images/${batch}/${name}`)
    else files.push(name.replace(/^[1-8]-/, ''))
  }
  return {
    ...message,
    ...content,
    ...(images.length ? { images } : {}),
    ...(files.length ? { files } : {}),
  }
}
