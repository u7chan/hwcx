import { memo, useMemo } from 'hono/jsx'
import type { DiffLine } from './diff'
import { GrowingScroll, chunked } from './text-preview'
import './diff-preview.css'

const signs = { added: '+', removed: '−', same: '', gap: '' }

const DiffChunk = memo(({ lines }: { lines: DiffLine[] }) => (
  <>
    {lines.map(({ kind, text, number }) => (
      <span class="line" data-kind={kind} data-number={number ?? ''} data-sign={signs[kind]}>
        {text + '\n'}
      </span>
    ))}
  </>
))

export const DiffPreview = memo(({ lines }: { lines: DiffLine[] }) => {
  const { chunks, digits } = useMemo(
    () => ({
      chunks: chunked(lines),
      digits: String(Math.max(...lines.slice(-200).map((line) => line.number ?? 0))).length,
    }),
    [lines],
  )
  return (
    <GrowingScroll>
      {(shown) => (
        <pre class="numbered-lines diff-lines" style={{ '--digits': String(digits) }}>
          {chunks.slice(0, shown).map((chunk, i) => (
            <DiffChunk key={i} lines={chunk} />
          ))}
        </pre>
      )}
    </GrowingScroll>
  )
})
