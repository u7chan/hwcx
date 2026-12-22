const threadListHash = /^(#chat\/[^/]+\/[^/]+)\/history$/

export function isThreadListHash(hash: string) {
  return threadListHash.test(hash)
}

export function threadListHashOf(chatHash: string) {
  return chatHash + '/history'
}

export function chatHashOf(hash: string) {
  return threadListHash.exec(hash)?.[1] ?? hash
}
