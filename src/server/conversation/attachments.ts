import type { Message } from './history'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { maxAttachmentBytes, maxAttachments } from '../../shared/attachments'
import { uuidPattern } from '../uuid'

export function attachmentFiles(values: unknown) {
  const files = [values ?? []].flat()
  if (files.length > maxAttachments) return null
  const valid = files.every(
    (file) => file instanceof File && file.size > 0 && file.size <= maxAttachmentBytes,
  )
  return valid ? (files as File[]) : null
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
  send: (message: string) => Promise<T>,
) {
  if (!files.length) return send(text)
  const folder = join(dir, 'attachments', crypto.randomUUID())
  await mkdir(folder, { recursive: true, mode: 0o700 })
  let sent = false
  try {
    const paths = []
    for (const [index, file] of files.entries()) {
      const path = join(folder, storedName(file, index))
      await writeFile(path, await file.bytes(), { mode: 0o600 })
      paths.push('- ' + path)
    }
    const result = await send(
      [text.trim() ? text : '', '<attached_files>\n' + paths.join('\n') + '\n</attached_files>']
        .filter(Boolean)
        .join('\n\n'),
    )
    sent = result === 'sent'
    return result
  } finally {
    if (!sent) await rm(folder, { recursive: true, force: true })
  }
}

const legacyImageNamePattern = /^image-[1-4]\.(?:png|jpeg|webp|gif)$/
const storedNamePattern = /^[1-8]-[\p{L}\p{N}._-]+$/u
const imageExtensionPattern = /\.(?:png|jpe?g|webp|gif)$/i

function isStoredName(name: string) {
  return legacyImageNamePattern.test(name) || storedNamePattern.test(name)
}

export function imageFile(dir: string, batch: string, name: string) {
  if (!uuidPattern.test(batch) || !isStoredName(name) || !imageExtensionPattern.test(name))
    return null
  return Bun.file(join(dir, 'attachments', batch, name))
}

export function messageAttachments(dir: string, message: Message): Message {
  if (message.role !== 'user' || !message.text.includes('<attached_files>')) return message
  const raw = message.text.trim().replaceAll('\r\n', '\n')
  const wrapped = /^<pasted_content id="([^"]+)">\s*([\s\S]*)\n<\/pasted_content id="\1">$/.exec(
    raw,
  )
  const content = wrapped?.[2]?.trim() ?? raw
  const start = content.lastIndexOf('<attached_files>\n')
  if (start < 0 || !content.endsWith('\n</attached_files>')) return message
  const lines = content.slice(start).split('\n').slice(1, -1)
  if (!lines.length || lines.length > maxAttachments) return message
  const prefix = '- ' + join(dir, 'attachments') + '/'
  const images = []
  const files = []
  for (const line of lines) {
    if (!line.startsWith(prefix)) return message
    const parts = line.slice(prefix.length).split('/')
    const [batch, name] = parts
    if (parts.length !== 2 || !batch || !name || !uuidPattern.test(batch) || !isStoredName(name))
      return message
    if (imageExtensionPattern.test(name)) images.push(`/api/conversation/images/${batch}/${name}`)
    else files.push(name.replace(/^[1-8]-/, ''))
  }
  return {
    ...message,
    text: content.slice(0, start).trimEnd(),
    ...(images.length ? { images } : {}),
    ...(files.length ? { files } : {}),
  }
}
