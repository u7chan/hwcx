import { type Child, memo } from 'hono/jsx'
import { CopyButton } from './copy-button'
import { highlighted } from './highlighted'
import { highlightLines, languageNamed } from './syntax'
import './markdown.css'

const code = /`[^`\n]+`/
const bold = /\*\*[^*\n]+\*\*/
const emphasis = /(?<![\w*\\])\*(?!\s)[^*\n]+(?<!\s)\*(?![\w*])/
const link = /\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)/
const fileLink = /\[[^\]\n]+\]\(file:\/\/[^\s)]+\)/
const bareUrl = /https?:\/\/[\w.~:/?#@!$&'()+,;=%-]*[\w~/#@$&+=%-]/
const inlineSyntax = new RegExp(
  `(${[code, bold, emphasis, link, fileLink, bareUrl].map((syntax) => syntax.source).join('|')})`,
  'g',
)

function inline(text: string): Child[] {
  return text.split(inlineSyntax).map((part, i) => {
    if (i % 2 === 0) return part
    if (part.startsWith('`')) return <code>{part.slice(1, -1)}</code>
    if (part.startsWith('**')) return <strong>{inline(part.slice(2, -2))}</strong>
    if (part.startsWith('*')) return <strong>{inline(part.slice(1, -1))}</strong>
    const end = part.indexOf('](')
    const [url, label] = part.startsWith('[')
      ? [part.slice(end + 2, -1), part.slice(1, end)]
      : [part, part]
    if (url.startsWith('file:')) return <>{inline(label)}</>
    return (
      <a href={url} target="_blank" rel="noreferrer">
        {label}
      </a>
    )
  })
}

const Code = memo(({ text, language }: { text: string; language?: string }) => (
  <code>
    {highlightLines(text.split('\n'), language).map((tokens, i) => [
      i ? '\n' : '',
      ...highlighted(tokens),
    ])}
  </code>
))

const revealFadeMs = 560
const revealMsPerChar = 7
const revealMinMs = 700
const revealMaxMs = 3000

function easeOutCubicInverse(progress: number) {
  return 1 - Math.cbrt(1 - progress)
}

function revealDelay(offset: number, length: number) {
  const durationMs = Math.min(revealMaxMs, Math.max(revealMinMs, length * revealMsPerChar))
  const lastStartMs = Math.max(0, durationMs - revealFadeMs)
  return { animationDelay: `${Math.round(lastStartMs * easeOutCubicInverse(offset / length))}ms` }
}

function cells(line: string) {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|'))
}

export function Markdown({ text, reveal = false }: { text: string; reveal?: boolean }) {
  const lines = text.split(/\r?\n/)
  const lineStarts = [0]
  for (const line of lines) lineStarts.push(lineStarts.at(-1)! + line.length + 1)
  const blocks: Child[] = []
  const list = /^([-*+]|\d+\.)\s+(.+)$/
  let i = 0
  while (i < lines.length) {
    const line = lines[i++]
    if (!line.trim()) continue
    const style = reveal ? revealDelay(lineStarts[i - 1], text.length) : undefined
    if (line.startsWith('```')) {
      const language = languageNamed(/^```\s*([^\s{:,]*)/.exec(line)![1])
      const start = i
      while (i < lines.length && lines[i].trim() !== '```') i++
      const codeText = lines.slice(start, i).join('\n')
      blocks.push(
        <div class="code-block" style={style}>
          <pre data-language={language}>
            <Code text={codeText} language={language} />
          </pre>
          <CopyButton text={codeText} />
        </div>,
      )
      i++
      continue
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(<hr style={style} />)
      continue
    }
    if (line.includes('|') && lines[i]?.includes('|')) {
      const headers = cells(line)
      const separator = cells(lines[i])
      if (
        separator.length === headers.length &&
        separator.every((cell) => /^:?-{3,}:?$/.test(cell))
      ) {
        i++
        const rows: string[][] = []
        while (lines[i]?.includes('|')) rows.push(cells(lines[i++]))
        blocks.push(
          <div class="table-scroll" style={style}>
            <table>
              <thead>
                <tr>
                  {headers.map((cell) => (
                    <th>{inline(cell)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr>
                    {headers.map((_, index) => (
                      <td>{inline(row[index] ?? '')}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        )
        continue
      }
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line)
    if (heading) {
      const Heading = `h${heading[1].length}` as 'h1'
      blocks.push(<Heading style={style}>{inline(heading[2])}</Heading>)
      continue
    }
    const item = list.exec(line)
    if (item) {
      const ordered = item[1].endsWith('.')
      const items = [<li>{inline(item[2])}</li>]
      while (i < lines.length) {
        const next = list.exec(lines[i])
        if (!next || next[1].endsWith('.') !== ordered) break
        items.push(<li>{inline(next[2])}</li>)
        i++
      }
      blocks.push(
        ordered ? (
          <ol start={parseInt(item[1], 10)} style={style}>
            {items}
          </ol>
        ) : (
          <ul style={style}>{items}</ul>
        ),
      )
      continue
    }
    blocks.push(<p style={style}>{inline(line)}</p>)
  }
  return <div class={reveal ? 'markdown reveal' : 'markdown'}>{blocks}</div>
}
