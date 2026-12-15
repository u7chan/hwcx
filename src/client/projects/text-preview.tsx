import { memo, useMemo, useState } from 'hono/jsx'
import { parseCsv } from './csv'
import { Markdown } from './markdown'
import { highlightLines } from './syntax'
import type { Token } from './syntax'

const rowsPerChunk = 1000

function chunked<T>(rows: T[]) {
  return Array.from({ length: Math.ceil(rows.length / rowsPerChunk) }, (_, i) =>
    rows.slice(i * rowsPerChunk, (i + 1) * rowsPerChunk),
  )
}

export function textLines(text: string) {
  return text.replace(/\r?\n$/, '').split(/\r?\n/)
}

const LineChunk = memo(({ lines }: { lines: Token[][] }) => (
  <>
    {lines.map((tokens) => (
      <span class="line">
        {tokens.map(({ text, kind }) =>
          kind ? <span class={'syntax-' + kind}>{text}</span> : text,
        )}
        {'\n'}
      </span>
    ))}
  </>
))

const RowChunk = memo(({ rows, columns }: { rows: string[][]; columns: number }) => (
  <tbody>
    {rows.map((row) => (
      <tr>
        {Array.from({ length: columns }, (_, column) => (
          <td>{row[column]}</td>
        ))}
      </tr>
    ))}
  </tbody>
))

function NumberedLines({ text, path, shown }: { text: string; path: string; shown: number }) {
  const { chunks, digits } = useMemo(() => {
    const lines = textLines(text)
    return { chunks: chunked(highlightLines(lines, path)), digits: String(lines.length).length }
  }, [text, path])
  return (
    <pre class="numbered-lines" style={{ '--digits': String(digits) }}>
      {chunks.slice(0, shown).map((lines, i) => (
        <LineChunk key={i} lines={lines} />
      ))}
    </pre>
  )
}

function CsvTable({ text, shown }: { text: string; shown: number }) {
  const { header, chunks, columns } = useMemo(() => {
    const rows = parseCsv(text)
    return {
      header: rows[0] ?? [],
      chunks: chunked(rows.slice(1)),
      columns: rows.reduce((most, row) => Math.max(most, row.length), 0),
    }
  }, [text])
  return (
    <table class="csv-table">
      <thead>
        <tr>
          {Array.from({ length: columns }, (_, column) => (
            <th>{header[column]}</th>
          ))}
        </tr>
      </thead>
      {chunks.slice(0, shown).map((rows, i) => (
        <RowChunk key={i} rows={rows} columns={columns} />
      ))}
    </table>
  )
}

function CodePreview({ text, path, table }: { text: string; path: string; table: boolean }) {
  const [shown, setShown] = useState(1)
  return (
    <div
      class="code-preview"
      onScroll={({ currentTarget }: Event) => {
        const { scrollHeight, scrollTop, clientHeight } = currentTarget as HTMLElement
        if (scrollHeight - scrollTop < clientHeight * 4) setShown(shown + 1)
      }}
    >
      {table ? (
        <CsvTable text={text} shown={shown} />
      ) : (
        <NumberedLines text={text} path={path} shown={shown} />
      )}
    </div>
  )
}

export const TextPreview = memo(
  ({ text, path, raw }: { text: string; path: string; raw: boolean }) => {
    if (/\.md$/i.test(path))
      return (
        <div class="text-preview">
          <Markdown text={text} />
        </div>
      )
    const table = !raw && /\.csv$/i.test(path)
    return <CodePreview key={String(table)} text={text} path={path} table={table} />
  },
)
