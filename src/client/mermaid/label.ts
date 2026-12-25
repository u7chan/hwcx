export const lineHeight = 19
const fontSize = 13
const maxLineWidth = 236

const characterWidths: [RegExp, number][] = [
  [/[ijlI.,:;'|!]/, 0.29],
  [/[ frt()[\]{}\-"`/\\*]/, 0.38],
  [/[mwMW@%]/, 0.88],
  [/[A-Z&#+<>=~]/, 0.66],
  [/[!-~]/, 0.58],
  [/[\uff61-\uff9f]/, 0.5],
  [/\p{M}/u, 0],
]

const entities: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

const entityNames = Object.keys(entities).flatMap((name) => [name, name.toUpperCase()])
export const entitySource = `(?:&#|&|#)(?:\\d+|${entityNames.join('|')});`
const entity = new RegExp(entitySource, 'g')

const words = new Intl.Segmenter('ja', { granularity: 'word' })

export function textWidth(text: string) {
  let width = 0
  for (const character of text)
    width += characterWidths.find(([pattern]) => pattern.test(character))?.[1] ?? 1
  return width * fontSize
}

export function labelSize(lines: string[]) {
  return { width: Math.max(0, ...lines.map(textWidth)), height: lines.length * lineHeight }
}

function wrapped(line: string) {
  const lines = ['']
  for (const { segment, isWordLike } of words.segment(line)) {
    const current = lines.at(-1)!
    if (isWordLike && current && textWidth(current + segment) > maxLineWidth) lines.push(segment)
    else lines[lines.length - 1] += segment
  }
  return lines.map((part) => part.trim())
}

function decoded(text: string) {
  return text.replace(entity, (source) => {
    const name = source.replace(/[&#;]/g, '').toLowerCase()
    if (Object.hasOwn(entities, name)) return entities[name]
    return Number(name) <= 0x10ffff ? String.fromCodePoint(Number(name)) : source
  })
}

export function labelLines(source: string) {
  const text = source
    .trim()
    .replace(/^"([^]*)"$/, '$1')
    .replace(/^`([^]*)`$/, '$1')
    .replace(/<\/?(?:b|i|u|s|em|strong|small|code|span|font)(?:\s[^>]*)?>/gi, '')
  if (!text.trim()) return []
  return text.split(/<br\s*\/?>|\\n|\n/i).flatMap((line) => wrapped(decoded(line)))
}
