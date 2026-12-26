import { mkdirSync, writeFileSync } from 'node:fs'

export const generatedInside = '/generated'

const extensions: Record<string, string> = {
  'application/pdf': 'pdf',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/wave': 'wav',
  'audio/webm': 'webm',
  'audio/x-wav': 'wav',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
}

const generatedDir = (agentDir: string) => agentDir + '/generated'

export function makeGeneratedDir(agentDir: string) {
  mkdirSync(generatedDir(agentDir), { recursive: true, mode: 0o700 })
  return generatedDir(agentDir)
}

export function saveGeneratedFile(
  agentDir: string,
  name: string,
  mimeType: string | undefined,
  base64: string,
) {
  const bytes = Buffer.from(base64, 'base64')
  const type = mimeType?.split(';')[0]!.trim().toLowerCase() ?? ''
  const extension = Object.hasOwn(extensions, type) ? extensions[type] : 'bin'
  const file = `${name}.${extension}`
  writeFileSync(generatedDir(agentDir) + '/' + file, bytes, { flag: 'wx', mode: 0o644 })
  return { path: generatedInside + '/' + file, size: bytes.length }
}
