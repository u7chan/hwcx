import type { Message } from './history'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { imageTypes, maxImageBytes, maxImages } from '../../shared/images'

function decode(value: unknown) {
  if (typeof value !== 'string') return null
  const comma = value.indexOf(',')
  const type = value.slice(5, comma - 7)
  if (!imageTypes.includes(type) || !value.startsWith(`data:${type};base64,`)) return null
  const encoded = value.slice(comma + 1)
  if (encoded.length > Math.ceil(maxImageBytes / 3) * 4) return null
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length > maxImageBytes || bytes.toString('base64') !== encoded) return null
  const header = bytes.toString('latin1', 0, 12)
  const valid =
    (type === 'image/png' && header.startsWith('\x89PNG\r\n\x1a\n')) ||
    (type === 'image/jpeg' && header.startsWith('\xff\xd8\xff')) ||
    (type === 'image/gif' && /^GIF8[79]a/.test(header)) ||
    (type === 'image/webp' && header.startsWith('RIFF') && header.endsWith('WEBP'))
  return valid ? { bytes, extension: type.slice(6) } : null
}

export function decodeImages(values: unknown) {
  if (!Array.isArray(values) || values.length > maxImages) return null
  const images = []
  for (const value of values) {
    const image = decode(value)
    if (!image) return null
    images.push(image)
  }
  return images
}

export async function withImages<T extends string>(
  dir: string,
  text: string,
  images: NonNullable<ReturnType<typeof decodeImages>>,
  send: (message: string) => Promise<T>,
) {
  if (!images.length) return send(text)
  const folder = join(dir, 'attachments', crypto.randomUUID())
  await mkdir(folder, { recursive: true, mode: 0o700 })
  let sent = false
  try {
    const paths = []
    for (const image of images) {
      const path = join(folder, `image-${paths.length + 1}.${image.extension}`)
      await writeFile(path, image.bytes, { mode: 0o600 })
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

const batchPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const namePattern = /^image-[1-4]\.(?:png|jpeg|webp|gif)$/

export function imageFile(dir: string, batch: string, name: string) {
  if (!batchPattern.test(batch) || !namePattern.test(name)) return null
  return Bun.file(join(dir, 'attachments', batch, name))
}

export function messageImages(dir: string, message: Message): Message {
  if (message.role !== 'user' || !message.text.includes('<attached_files>')) return message
  const raw = message.text.trim().replaceAll('\r\n', '\n')
  const wrapped = /^<pasted_content id="(\d+)">\s*([\s\S]*)\n<\/pasted_content id="\1">$/.exec(raw)
  const content = wrapped?.[2]?.trim() ?? raw
  const start = content.lastIndexOf('<attached_files>\n')
  if (start < 0 || !content.endsWith('\n</attached_files>')) return message
  const lines = content.slice(start).split('\n').slice(1, -1)
  if (!lines.length || lines.length > maxImages) return message
  const prefix = '- ' + join(dir, 'attachments') + '/'
  const images = []
  for (const line of lines) {
    if (!line.startsWith(prefix)) return message
    const parts = line.slice(prefix.length).split('/')
    const [batch, name] = parts
    if (parts.length !== 2 || !batch || !name || !imageFile(dir, batch, name)) return message
    images.push(`/api/sandbox/images/${batch}/${name}`)
  }
  return { ...message, text: content.slice(0, start).trimEnd(), images }
}
