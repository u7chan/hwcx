import { minMaskedLength } from '../../shared/environment'

const replacement = '[REDACTED]'
const byteString = 'latin1'

function maskedTexts(secrets: string[]) {
  const texts = secrets.flatMap((secret) => [
    secret,
    ...secret.split('\n').map((line) => line.trim()),
  ])
  return [...new Set(texts)]
    .filter((text) => text.length >= minMaskedLength)
    .map((text) => Buffer.from(text).toString(byteString))
    .toSorted((a, b) => b.length - a.length)
}

export function createMasker(secrets: string[]) {
  const texts = maskedTexts(secrets)
  if (!texts.length) return
  const pattern = new RegExp(
    texts.map((text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|'),
    'g',
  )
  const mask = (text: string) => Buffer.from(text.replace(pattern, replacement), byteString)

  function startOfUnfinishedSecret(text: string) {
    const earliest = Math.max(0, text.length - texts[0]!.length + 1)
    for (let start = earliest; start < text.length; start++) {
      const ending = text.slice(start)
      if (texts.some((secret) => secret.length > ending.length && secret.startsWith(ending)))
        return start
    }
    return text.length
  }

  return () => {
    let held = ''
    return {
      push(chunk: Uint8Array) {
        const text = held + Buffer.from(chunk).toString(byteString)
        let end = startOfUnfinishedSecret(text)
        for (const { index, 0: secret } of text.matchAll(pattern))
          if (index < end && index + secret.length > end) end = index + secret.length
        held = text.slice(end)
        return mask(text.slice(0, end))
      },
      flush: () => mask(held),
    }
  }
}
