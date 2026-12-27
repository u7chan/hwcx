import { type Child, memo } from 'hono/jsx'
import { agentIdPattern } from '../../shared/messaging'
import { markdownImagePattern } from '../../shared/attachments'
import { MermaidDiagram } from '../mermaid/mermaid-diagram'
import { ImagePreview } from './image-preview'
import { CopyButton } from './copy-button'
import { highlighted } from './highlighted'
import { highlightLines, languageNamed } from './syntax'
import './markdown.css'

const code = /(?<!`)(?<backticks>`+)(?!`)[^\n]+?(?<!`)\k<backticks>(?!`)/
const bold = /\*\*[^*\n]+\*\*/
const emphasis = /(?<![\w*\\])\*(?!\s)[^*\n]+(?<!\s)\*(?![\w*])/
const sub = /<sub>(?:(?!<\/sub>)[^\n])+<\/sub>/
const lineBreak = /<br\s*\/?>/
const bareUrl = /https?:\/\/(?:\[::1\])?[\w.~:/?#@!$&'()+,;=%-]*[\w~/#@$&+=%-]/

function syntax(...patterns: RegExp[]) {
  return new RegExp(`(${patterns.map((pattern) => pattern.source).join('|')})`, 'gi')
}

const previewPatterns = [code, bold, emphasis, sub, /(?<!!)\[[^\]\n]+\]\([^\s)]+\)/, bareUrl]
const inlinePatterns = [...previewPatterns, markdownImagePattern, agentIdPattern]
const inlineSyntax = syntax(...inlinePatterns)
const previewSyntax = syntax(...previewPatterns)
const tableInlineSyntax = syntax(...inlinePatterns, lineBreak)
const tablePreviewSyntax = syntax(...previewPatterns, lineBreak)

type LocalLink = (href: string, label: Child) => Child
type InlineLinks = {
  image?: (path: string, alt: string) => Child
  localLink?: LocalLink
  webLink?: (url: string) => string | undefined
  commits: readonly string[]
  openCommit?: (hash: string) => void
  agentPage?: (id: string) => string | undefined
  lineBreaks?: boolean
}

function AgentId({ href, children }: { href?: string; children: Child }) {
  if (!href) return <>{children}</>
  return (
    <a class="agent-id-link" href={href}>
      {children}
    </a>
  )
}

function CodeOrCommit({ text, commits, openCommit, agentPage }: InlineLinks & { text: string }) {
  if (agentIdPattern.exec(text)?.[0] === text)
    return (
      <AgentId href={agentPage?.(text)}>
        <code>{text}</code>
      </AgentId>
    )
  if (!openCommit || !commits.includes(text)) return <code>{text}</code>
  return (
    <button
      type="button"
      class="commit-link"
      aria-haspopup="dialog"
      onClick={() => openCommit(text)}
    >
      <code>{text}</code>
    </button>
  )
}

function codeText(source: string, backtickCount: number) {
  const content = source.slice(backtickCount, -backtickCount)
  return /^ .*[^ ].* $/.test(content) ? content.slice(1, -1) : content
}

function inline(text: string, links: InlineLinks): Child[] {
  const pattern =
    links.localLink && !links.agentPage
      ? links.lineBreaks
        ? tablePreviewSyntax
        : previewSyntax
      : links.lineBreaks
        ? tableInlineSyntax
        : inlineSyntax
  return text.split(pattern).map((part, i, parts) => {
    if (i % 3 === 0) return part
    if (i % 3 === 2) return null
    const backticks = parts[i + 1]
    if (backticks) return <CodeOrCommit text={codeText(part, backticks.length)} {...links} />
    if (part.startsWith('**')) return <strong>{inline(part.slice(2, -2), links)}</strong>
    if (part.startsWith('*')) return <strong>{inline(part.slice(1, -1), links)}</strong>
    if (/^<sub>/i.test(part)) return <sub>{inline(part.slice(5, -6), links)}</sub>
    if (/^<br\s*\/?>$/i.test(part)) return <br />
    if (/^hwcx_/i.test(part)) return <AgentId href={links.agentPage?.(part)}>{part}</AgentId>
    const end = part.indexOf('](')
    if (part.startsWith('![')) {
      const alt = part.slice(2, end)
      return links.image?.(part.slice(end + 2, -1), alt) ?? alt
    }
    const [url, label] = part.startsWith('[')
      ? [part.slice(end + 2, -1), part.slice(1, end)]
      : [part, part]
    if (!/^https?:\/\//i.test(url)) {
      const local = links.localLink?.(url, inline(label, { commits: [] }))
      if (local !== undefined) return local
      if (/^file:/i.test(url)) return <>{inline(label, links)}</>
      return part
    }
    const href = links.webLink?.(url) ?? url
    return (
      <a href={href} target="_blank" rel="noreferrer">
        {label === url ? href : label}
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

function tableCell(text: string, links: InlineLinks) {
  return inline(text, { ...links, lineBreaks: true })
}

function columnStyle(separator: string) {
  if (!separator.endsWith(':')) return undefined
  return { textAlign: separator.startsWith(':') ? 'center' : 'right' }
}

function cells(line: string) {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|'))
}

export function Markdown({
  text,
  reveal = false,
  commits = [],
  images,
  inlineImages,
  localLink,
  webLink,
  openCommit,
  agentPage,
}: {
  text: string
  reveal?: boolean
  localLink?: LocalLink
  webLink?: (url: string) => string | undefined
  images?: string[]
  inlineImages?: Record<string, string>
  commits?: readonly string[]
  openCommit?: (hash: string) => void
  agentPage?: (id: string) => string | undefined
}) {
  const remaining = new Set(images)
  function image(path: string, alt: string) {
    if (!inlineImages || !Object.hasOwn(inlineImages, path)) return alt
    const src = inlineImages[path]
    remaining.delete(src)
    return (
      <span class="message-images generated-images">
        <ImagePreview src={src} alt={alt} />
      </span>
    )
  }
  const links = { commits, openCommit, localLink, webLink, agentPage, image }
  const lines = text.split(/\r?\n/)
  const lineStarts = [0]
  for (const line of lines) lineStarts.push(lineStarts.at(-1)! + line.length + 1)
  const blocks: Child[] = []
  const list = /^\s*([-*+]|\d+\.)\s+(.+)$/
  let i = 0
  while (i < lines.length) {
    const line = lines[i++]
    if (!line.trim()) continue
    const style = reveal ? revealDelay(lineStarts[i - 1], text.length) : undefined
    const fence = /^(\s*)(`{3,})(?!.*`)\s*([^\s{:,]*)/.exec(line)
    if (fence) {
      const language = languageNamed(fence[3])
      const fenceIndent = new RegExp(`^\\s{0,${fence[1].length}}`)
      const closingFence = new RegExp(`^\\s*\`{${fence[2].length},}\\s*$`)
      const start = i
      while (i < lines.length && !closingFence.test(lines[i])) i++
      const codeText = lines
        .slice(start, i)
        .map((codeLine) => codeLine.replace(fenceIndent, ''))
        .join('\n')
      const codeBlock = (
        <div class="code-block" style={style}>
          <pre data-language={language}>
            <Code text={codeText} language={language} />
          </pre>
          <CopyButton text={codeText} />
        </div>
      )
      blocks.push(
        fence[3].toLowerCase() === 'mermaid' ? (
          <MermaidDiagram source={codeText} style={style} fallback={codeBlock} />
        ) : (
          codeBlock
        ),
      )
      i++
      continue
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(<hr style={style} />)
      continue
    }
    if (line.includes('|') && lines[i]?.includes('|') && !list.test(lines[i])) {
      const headers = cells(line)
      const separator = cells(lines[i])
      if (separator.length === headers.length && separator.every((cell) => /^:?-+:?$/.test(cell))) {
        i++
        const columnStyles = separator.map(columnStyle)
        const rows: string[][] = []
        while (lines[i]?.includes('|')) rows.push(cells(lines[i++]))
        blocks.push(
          <div class="table-scroll" style={style}>
            <table>
              <thead>
                <tr>
                  {headers.map((cell, index) => (
                    <th style={columnStyles[index]}>{tableCell(cell, links)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr>
                    {headers.map((_, index) => (
                      <td style={columnStyles[index]}>{tableCell(row[index] ?? '', links)}</td>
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
      blocks.push(<Heading style={style}>{inline(heading[2], links)}</Heading>)
      continue
    }
    const item = list.exec(line)
    if (item) {
      const ordered = item[1].endsWith('.')
      const items = [<li>{inline(item[2], links)}</li>]
      while (i < lines.length) {
        const next = list.exec(lines[i])
        if (!next || next[1].endsWith('.') !== ordered) break
        items.push(<li>{inline(next[2], links)}</li>)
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
    blocks.push(<p style={style}>{inline(line, links)}</p>)
  }
  return (
    <>
      <div class={reveal ? 'markdown reveal' : 'markdown'}>{blocks}</div>
      {remaining.size > 0 && (
        <div class="message-images generated-images">
          {[...remaining].map((src, index) => (
            <ImagePreview key={src} src={src} alt={`生成画像${index + 1}`} />
          ))}
        </div>
      )}
    </>
  )
}
