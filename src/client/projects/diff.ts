import { type Token, highlightLines, languageOfFile } from './syntax'

export type DiffLine = {
  kind: 'same' | 'added' | 'removed' | 'gap' | 'file' | 'note'
  text: string
  tokens?: Token[]
  number?: number
  oldNumber?: number
}
export type DiffRow = { before?: DiffLine; after?: DiffLine }

const kinds = { ' ': 'same', '+': 'added', '-': 'removed' } as const

export function parseDiff(diff: string) {
  const lines: DiffLine[] = []
  let before = 0
  let after = 0
  for (const line of diff.split('\n')) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (hunk) {
      before = Number(hunk[1])
      after = Number(hunk[2])
      if (lines.length) lines.push({ kind: 'gap', text: '' })
      continue
    }
    const kind = kinds[line[0] as keyof typeof kinds]
    if (!kind) continue
    lines.push({
      kind,
      text: line.slice(1).replace(/\r$/, ''),
      number: kind === 'removed' ? before : after,
      oldNumber: before,
    })
    if (kind !== 'added') before++
    if (kind !== 'removed') after++
  }
  return lines
}

function highlightSide(hunk: DiffLine[], hiddenKind: DiffLine['kind'], language?: string) {
  const side = hunk.filter(({ kind }) => kind !== hiddenKind)
  const highlighted = highlightLines(
    side.map(({ text }) => text),
    language,
  )
  side.forEach((line, i) => (line.tokens = highlighted[i]))
}

export function highlightDiff(lines: DiffLine[], path: string) {
  const language = languageOfFile(path)
  let start = 0
  while (start < lines.length) {
    const gap = lines.findIndex(({ kind }, i) => i >= start && kind === 'gap')
    const end = gap < 0 ? lines.length : gap
    const hunk = lines.slice(start, end)
    highlightSide(hunk, 'added', language)
    highlightSide(hunk, 'removed', language)
    start = end + 1
  }
  return lines
}

export function pairedRows(lines: DiffLine[]) {
  const rows: DiffRow[] = []
  let changeStart = 0
  let added = 0
  for (const line of lines) {
    if (line.kind === 'file' || line.kind === 'note') {
      rows.push({ before: line })
      changeStart = rows.length
      added = 0
      continue
    }
    if (line.kind === 'added') {
      const row = rows[changeStart + added]
      if (row) row.after = line
      else rows.push({ after: line })
      added++
      continue
    }
    if (line.kind === 'removed') {
      if (added) {
        changeStart = rows.length
        added = 0
      }
      rows.push({ before: line })
      continue
    }
    rows.push({ before: { ...line, number: line.oldNumber }, after: line })
    changeStart = rows.length
    added = 0
  }
  return rows
}
