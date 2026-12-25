import { entitySource } from './label'

const quoted = '"[^"]*"'
const link = '--|==|-\\.|\\.\\.'
const styling = `(?:classDef|class|style|linkStyle|click)\\s+(?=[\\p{L}\\p{N}_])(?:${quoted}|(?!${link})[^;"])*`
const statement = new RegExp(`(?:${entitySource}|[^;])+`, 'gu')
const statementWithQuotes = new RegExp(
  `\\s*${styling}(?=;|$)|(?:${quoted}|${entitySource}|[^;])+`,
  'gu',
)

function withoutComments(lines: string[]) {
  return lines.map((line) => line.trim()).filter((line) => line && !line.startsWith('%%'))
}

export function statements(text: string, { quotes }: { quotes: boolean }) {
  const pattern = quotes ? statementWithQuotes : statement
  return withoutComments(
    withoutComments(text.split(/\r?\n/)).flatMap((line) => line.match(pattern) ?? []),
  )
}

export const stylingStatement = new RegExp(`^${styling}$`, 'u')
