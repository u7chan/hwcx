import { entitySource } from './label'

const quoted = '"[^"]*"'
const styling = '(?:classDef|class|style|linkStyle|click)\\s'
const statement = new RegExp(`(?:${entitySource}|[^;])+`, 'gi')
const statementWithQuotes = new RegExp(
  `\\s*${styling}(?:${quoted}|[^;])*|(?:${quoted}|${entitySource}|[^;])+`,
  'gi',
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

export const stylingStatement = new RegExp(`^${styling}`)
