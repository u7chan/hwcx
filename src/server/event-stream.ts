function eventData(event: string) {
  return event
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trimStart())
    .join('\n')
}

export async function* readEventData(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const decoder = new TextDecoder()
  const separator = /\r?\n\r?\n/
  let chunks: string[] = []
  let tail = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return
      const text = decoder.decode(value, { stream: true })
      const received = tail + text
      tail = received.slice(-3)
      chunks.push(text)
      if (!separator.test(received)) continue
      const events = chunks.join('').split(separator)
      chunks = [events.pop()!]
      for (const event of events) yield eventData(event)
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}
