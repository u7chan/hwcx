import type { Child } from 'hono/jsx'

function inline(text: string) {
  return text
    .split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g)
    .map((part, i) => {
      if (i % 2 === 0) return part
      if (part.startsWith('`')) return <code>{part.slice(1, -1)}</code>
      if (part.startsWith('**')) return <strong>{part.slice(2, -2)}</strong>
      const end = part.indexOf('](')
      return (
        <a href={part.slice(end + 2, -1)} target="_blank" rel="noreferrer">
          {part.slice(1, end)}
        </a>
      )
    })
}

function cells(line: string) {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|'))
}

export function Markdown({ text }: { text: string }) {
  const lines = text.split(/\r?\n/)
  const blocks: Child[] = []
  const list = /^([-*+]|\d+\.)\s+(.+)$/
  let i = 0
  while (i < lines.length) {
    const line = lines[i++]
    if (!line.trim()) continue
    if (line.startsWith('```')) {
      const start = i
      while (i < lines.length && lines[i].trim() !== '```') i++
      blocks.push(
        <pre>
          <code>{lines.slice(start, i).join('\n')}</code>
        </pre>,
      )
      i++
      continue
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(<hr />)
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
          <div class="table-scroll">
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
      blocks.push(<Heading>{inline(heading[2])}</Heading>)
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
      blocks.push(ordered ? <ol start={parseInt(item[1], 10)}>{items}</ol> : <ul>{items}</ul>)
      continue
    }
    blocks.push(<p>{inline(line)}</p>)
  }
  return <div class="markdown">{blocks}</div>
}
