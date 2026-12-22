import { stat } from 'node:fs/promises'

export function* completeRecords(content: string) {
  for (const line of content.split('\n')) {
    if (!line) continue
    try {
      yield JSON.parse(line)
    } catch {}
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
    const value = parse(await Bun.file(path).text(), path)
    known.set(path, { mtimeMs, value })
    return value
  }
}
