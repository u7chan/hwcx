const field = /(?:"((?:[^"]|"")*)"|([^,\r\n]*))(,|\r?\n|\r|$)/y

export function parseCsv(text: string) {
  const rows: string[][] = []
  let row: string[] = []
  field.lastIndex = 0
  while (field.lastIndex < text.length || row.length) {
    const start = field.lastIndex
    const [, quoted, plain = '', delimiter] = field.exec(text)!
    row.push(quoted?.replaceAll('""', '"') ?? plain)
    if (delimiter === ',') continue
    rows.push(row)
    row = []
    if (field.lastIndex === start) break
  }
  return rows
}
