import { memo, useMemo } from 'hono/jsx'
import { type DiffLine, type DiffRow, pairedRows } from './diff'
import { highlighted } from './highlighted'
import { GrowingScroll, chunked } from './text-preview'
import './diff-preview.css'

const signs = { added: '+', removed: '−', same: '', gap: '', file: '', note: '' }

const wholeRowKinds: DiffLine['kind'][] = ['file', 'note']

function Line({ line }: { line?: DiffLine }) {
  if (!line) return <span class="line" data-kind="none" />
  const { kind, text, tokens, number } = line
  return (
    <span class="line" data-kind={kind} data-number={number ?? ''} data-sign={signs[kind]}>
      {tokens ? highlighted(tokens) : wholeRowKinds.includes(kind) && text}
      {'\n'}
    </span>
  )
}

const LineChunk = memo(({ lines }: { lines: DiffLine[] }) => (
  <>
    {lines.map((line) => (
      <Line line={line} />
    ))}
  </>
))

const RowChunk = memo(({ rows }: { rows: DiffRow[] }) => (
  <>
    {rows.map(({ before, after }) => (
      <span class="diff-row">
        <Line line={before} />
        {!(before && wholeRowKinds.includes(before.kind)) && <Line line={after} />}
      </span>
    ))}
  </>
))

export const DiffPreview = memo(({ lines, split }: { lines: DiffLine[]; split: boolean }) => {
  const chunks = useMemo(
    () =>
      split
        ? chunked(pairedRows(lines)).map((rows, i) => <RowChunk key={i} rows={rows} />)
        : chunked(lines).map((chunk, i) => <LineChunk key={i} lines={chunk} />),
    [lines, split],
  )
  const digits = String(Math.max(...lines.slice(-200).map((line) => line.number ?? 0))).length
  return (
    <GrowingScroll>
      {(shown) => (
        <pre
          class={split ? 'numbered-lines diff-lines split' : 'numbered-lines diff-lines'}
          style={{ '--digits': String(digits) }}
        >
          {chunks.slice(0, shown)}
        </pre>
      )}
    </GrowingScroll>
  )
})
