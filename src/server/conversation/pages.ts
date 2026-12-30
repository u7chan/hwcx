import type { DisplayedMessage } from './command-output'
import { startsTurn } from './turns'

const maxPageBytes = 100_000
const maxPageItems = 50

function exceedsPage(messages: DisplayedMessage[]) {
  return (
    messages.length > maxPageItems || Buffer.byteLength(JSON.stringify(messages)) > maxPageBytes
  )
}

export function pageStart(messages: DisplayedMessage[], end = messages.length) {
  const turnStarts = messages.flatMap((message, index) => (startsTurn(message) ? index : []))
  turnStarts[0] = 0
  let start = end
  for (const turnStart of turnStarts.filter((index) => index < end).reverse()) {
    const exceeds = exceedsPage(messages.slice(turnStart, end))
    if (exceeds && start < end) break
    start = turnStart
    if (exceeds) break
  }
  return start
}

export function olderItemsOf(messages: DisplayedMessage[], start: number) {
  return {
    before: start > 0 ? messages[start]!.id : null,
    olderVersion: Bun.hash(JSON.stringify(messages.slice(0, start))).toString(36),
  }
}
