import { stat } from 'node:fs/promises'
import { readHomeFile } from '../isolation/home-files'

export function* completeRecords(content: string) {
  for (const line of content.split('\n')) {
    if (!line) continue
    try {
      yield JSON.parse(line)
    } catch {}
  }
}

export async function* jsonMessages<T>(stream: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const line of lines) if (line.trim()) yield JSON.parse(line)
  }
}

export function fileReaderCachedByMtime<T>(parse: (content: string, path: string) => T) {
  const known = new Map<string, { mtimeMs: number; value: T }>()
  return async (path: string) => {
    const mtimeMs = await stat(path).then(
      (file) => file.mtimeMs,
      () => undefined,
    )
    if (mtimeMs === undefined) return
    const cached = known.get(path)
    if (cached?.mtimeMs === mtimeMs) return cached.value
    const content = await readHomeFile(path)
    if (content === undefined) return
    const value = parse(content, path)
    known.set(path, { mtimeMs, value })
    return value
  }
}
