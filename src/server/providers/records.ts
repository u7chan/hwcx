export function* completeRecords(content: string) {
  for (const line of content.split('\n')) {
    if (!line) continue
    try {
      yield JSON.parse(line)
    } catch {}
  }
}
