const tabWidth = 4

function indentWidth(line: string) {
  const [indent = ''] = line.match(/^[ \t]*(?=\S)/) ?? []
  return indent.replaceAll('\t', ' '.repeat(tabWidth)).length
}

export function lineIndents(lines: string[]) {
  const widths = lines.map(indentWidth)
  const unit = widths.reduce((least, width) => (width && width < least ? width : least), Infinity)
  let below = 0
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]!.trim()) below = widths[i]!
    else widths[i] = below
  }
  let above = 0
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.trim()) above = widths[i]!
    else widths[i] = Math.min(above, widths[i]!)
  }
  return { widths, unit: Number.isFinite(unit) ? unit : 0 }
}
