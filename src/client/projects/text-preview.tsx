import { memo, useEffect, useLayoutEffect, useRef, useMemo, useState, type Child } from 'hono/jsx'
import { parseCsv } from './csv'
import { highlighted } from './highlighted'
import { lineIndents } from './indents'
import { filePreviewKind, fileUrl, openLinkedFile } from './file-preview-store'
import { lineRange, markdownTarget } from './markdown-link'
import { Markdown } from './markdown'
import { type Token, highlightLines, languageOfFile } from './syntax'
import './text-preview.css'

export const indentedExtensions = /\.(?:json|ya?ml)$/i
const rowsPerChunk = 1000

type Line = { selected: boolean; tokens: Token[]; indent?: number }

export function chunked<T>(rows: T[]) {
  return Array.from({ length: Math.ceil(rows.length / rowsPerChunk) }, (_, i) =>
    rows.slice(i * rowsPerChunk, (i + 1) * rowsPerChunk),
  )
}

export function textLines(text: string) {
  return text.replace(/\r?\n$/, '').split(/\r?\n/)
}

const LineChunk = memo(({ lines }: { lines: Line[] }) => (
  <>
    {lines.map(({ tokens, indent, selected }) => (
      <span
        class={selected ? 'line selected' : 'line'}
        style={indent ? { '--indent': String(indent) } : undefined}
      >
        {highlighted(tokens)}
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

function numberedLines(text: string, path: string, anchor?: string) {
  const range = lineRange(anchor)
  const lines = textLines(text)
  const { widths, unit } = indentedExtensions.test(path)
    ? lineIndents(lines)
    : { widths: [], unit: 0 }
  return {
    shownAtLeast:
      range && range.start <= lines.length ? Math.ceil(range.start / rowsPerChunk) + 1 : 1,
    chunks: chunked(
      highlightLines(lines, languageOfFile(path)).map((tokens, i): Line => ({
        selected: !!range && i + 1 >= range.start && i + 1 <= range.end,
        tokens,
        indent: widths[i],
      })),
    ),
    style: { '--digits': String(String(lines.length).length), '--indent-unit': String(unit) },
    indented: unit > 0,
  }
}

type CodeProps = { anchor?: string; text: string; path: string; indentGuides: boolean }

function NumberedLines({ text, path, anchor, indentGuides }: CodeProps) {
  const panel = useRef<HTMLPreElement>(null)
  const { chunks, style, indented, shownAtLeast } = useMemo(
    () => numberedLines(text, path, anchor),
    [text, path, anchor],
  )
  useEffect(() => {
    if (!anchor) return
    const frame = requestAnimationFrame(() =>
      panel.current?.querySelector('.selected')?.scrollIntoView({ block: 'center' }),
    )
    return () => cancelAnimationFrame(frame)
  }, [chunks])
  return (
    <GrowingScroll shownAtLeast={shownAtLeast}>
      {(shown) => (
        <pre
          ref={panel}
          class={indentGuides && indented ? 'numbered-lines indent-guides' : 'numbered-lines'}
          style={style}
        >
          {chunks.slice(0, shown).map((lines, i) => (
            <LineChunk key={i} lines={lines} />
          ))}
        </pre>
      )}
    </GrowingScroll>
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

export function GrowingScroll({
  children,
  shownAtLeast = 1,
}: {
  children: (shown: number) => Child
  shownAtLeast?: number
}) {
  const [scrolledShown, setShown] = useState(1)
  const shown = Math.max(scrolledShown, shownAtLeast)
  return (
    <div
      class="code-preview"
      onScroll={({ currentTarget }: Event) => {
        const { scrollHeight, scrollTop, clientHeight } = currentTarget as HTMLElement
        if (scrollHeight - scrollTop < clientHeight * 4) setShown(shown + 1)
      }}
    >
      {children(shown)}
    </div>
  )
}

function MarkdownPreview({ text, path, anchor }: { text: string; path: string; anchor?: string }) {
  const panel = useRef<HTMLDivElement>(null)
  function jump(fragment: string) {
    const root = panel.current
    if (!root) return
    if (!fragment) {
      root.scrollTop = 0
      return
    }
    const target = fragment.toLowerCase()
    for (const heading of root.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      const title = heading.textContent.trim().toLowerCase()
      const slug = title.replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-')
      if (title === target || slug === target) {
        heading.scrollIntoView({ block: 'start' })
        return
      }
    }
  }
  useLayoutEffect(() => {
    if (anchor) jump(anchor)
  }, [path, anchor])
  function localLink(href: string, label: Child) {
    const target = markdownTarget(path, href)
    if (!target) return label
    const view = filePreviewKind(target.path)
    if (view === 'pdf')
      return (
        <a href={fileUrl(target.path)} target="_blank" rel="noreferrer">
          {label}
        </a>
      )
    return (
      <button
        type="button"
        class="markdown-link"
        onClick={() => {
          if (target.path === path) jump(target.anchor)
          else void openLinkedFile({ ...target, view })
        }}
      >
        {label}
      </button>
    )
  }
  return (
    <div class="text-preview" ref={panel}>
      <Markdown text={text} localLink={localLink} />
    </div>
  )
}

export const TextPreview = memo(
  ({ text, path, raw, indentGuides, anchor }: CodeProps & { raw: boolean }) => {
    if (!raw && /\.md$/i.test(path))
      return <MarkdownPreview text={text} path={path} anchor={anchor} />
    if (!raw && /\.csv$/i.test(path))
      return <GrowingScroll>{(shown) => <CsvTable text={text} shown={shown} />}</GrowingScroll>
    return <NumberedLines text={text} path={path} indentGuides={indentGuides} anchor={anchor} />
  },
)
