export type Token = { text: string; kind?: string }

const maxHighlightedLineLength = 2000

const json =
  /(?<key>"(?:[^"\\]|\\.)*"(?=\s*:))|(?<string>"(?:[^"\\]|\\.)*")|(?<literal>\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)/gi
const yaml =
  /(?<comment>(?<=^|\s)#.*)|(?<key>(?<=^\s*(?:- +)*|[,{]\s*)(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s,[\]{}#"'&*!|>%@`-][^,[\]{}#"']*?)(?=\s*:(?:\s|$)))|(?<string>"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')|(?<literal>(?<=^\s*|[:-]\s+|[,[]\s*)(?:true|false|null|~|[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?=\s*(?:$|[,\]}]|\s#)))/gi
const yamlBlockStart = /(?:^|[:-]\s+)[|>][+-]?\d?[+-]?(?:\s+#.*)?$/

function tokenize(line: string, syntax: RegExp): Token[] {
  if (line.length > maxHighlightedLineLength) return [{ text: line }]
  const tokens: Token[] = []
  let end = 0
  for (const match of line.matchAll(syntax)) {
    if (match.index > end) tokens.push({ text: line.slice(end, match.index) })
    const kind = Object.entries(match.groups!).find(([, text]) => text !== undefined)![0]
    tokens.push({ text: match[0], kind })
    end = match.index + match[0].length
  }
  if (end < line.length) tokens.push({ text: line.slice(end) })
  return tokens
}

function highlightYaml(lines: string[]) {
  let blockIndent: number | null = null
  return lines.map((line) => {
    const indent = line.search(/\S/)
    if (blockIndent !== null && (indent < 0 || indent > blockIndent))
      return [{ text: line, kind: 'string' }]
    blockIndent = yamlBlockStart.test(line) ? indent : null
    return tokenize(line, yaml)
  })
}

export function highlightLines(lines: string[], path: string): Token[][] {
  if (/\.json$/i.test(path)) return lines.map((line) => tokenize(line, json))
  if (/\.ya?ml$/i.test(path)) return highlightYaml(lines)
  return lines.map((text) => [{ text }])
}
