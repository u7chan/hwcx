export type DiffLine = {
  kind: 'same' | 'added' | 'removed' | 'gap'
  text: string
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

export function pairedRows(lines: DiffLine[]) {
  const rows: DiffRow[] = []
  let changeStart = 0
  let added = 0
  for (const line of lines) {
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
