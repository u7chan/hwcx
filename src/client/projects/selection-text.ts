type Format = 'markdown' | 'plain'

const unselectable =
  'button:not(.commit-link), .message-meta, .command-meta, .message-files, .message-links, .turn-notice, details:not([open]) > :not(summary), details:not([open]) .command-description + .command-line, details[open] .command-description'

function listMarker(item: HTMLElement) {
  const list = item.parentElement
  if (!(list instanceof HTMLOListElement)) return '- '
  return `${list.start + Array.from(list.children).indexOf(item)}. `
}

function tableRow(cells: string[]) {
  return `| ${cells.join(' | ')} |\n`
}

function codeBlock(text: string, language: string, format: Format) {
  return format === 'markdown' ? `\`\`\`${language}\n${text}\n\`\`\`\n\n` : `${text}\n\n`
}

function decorate(element: HTMLElement, inner: string, format: Format) {
  const markdown = format === 'markdown'
  const block = inner.replace(/\n+$/, '')
  switch (element.tagName) {
    case 'LI':
      return `${listMarker(element)}${block}\n`
    case 'TH':
    case 'TD':
      return `${inner}\t`
    case 'TR': {
      const cells = inner.slice(0, -1).split('\t')
      return markdown
        ? tableRow(cells.map((cell) => cell.replaceAll('|', '\\|')))
        : `${cells.join('\t')}\n`
    }
    case 'THEAD':
      return markdown
        ? inner + tableRow(Array.from(element.querySelectorAll('th'), () => '---'))
        : inner
    case 'STRONG':
      return markdown ? `**${inner}**` : inner
    case 'SUB':
      return markdown ? `<sub>${inner}</sub>` : inner
    case 'CODE':
      return markdown && element.parentElement?.tagName !== 'PRE' ? `\`${inner}\`` : inner
    case 'A': {
      const href = element.getAttribute('href')
      return markdown && href !== inner ? `[${inner}](${href})` : inner
    }
    case 'PRE':
      return codeBlock(block, element.dataset.language ?? '', format)
    case 'H1':
    case 'H2':
    case 'H3':
    case 'H4':
    case 'H5':
    case 'H6':
      return `${markdown ? '#'.repeat(Number(element.tagName[1])) + ' ' : ''}${block}\n\n`
    case 'P':
    case 'UL':
    case 'OL':
    case 'TABLE':
    case 'SUMMARY':
      return `${block}\n\n`
    default:
      return inner
  }
}

function textWithin(node: Node, range: Range, format: Format): string {
  if (!range.intersectsNode(node)) return ''
  if (node instanceof Text)
    return node.data.slice(
      node === range.startContainer ? range.startOffset : 0,
      node === range.endContainer ? range.endOffset : undefined,
    )
  if (!(node instanceof HTMLElement) || node.matches(unselectable)) return ''
  const { mermaidSource } = node.dataset
  if (mermaidSource !== undefined) return codeBlock(mermaidSource, 'mermaid', format)
  if (node.tagName === 'HR') return format === 'markdown' ? '---\n\n' : ''
  const inner = Array.from(node.childNodes, (child) => textWithin(child, range, format)).join('')
  const selectedInside = node.contains(range.commonAncestorContainer)
  const emptyCell = node.matches('th, td')
  if (selectedInside || (!inner.trim() && !emptyCell)) return inner
  return decorate(node, inner, format)
}

export function selectionText(root: HTMLElement, range: Range, format: Format) {
  return textWithin(root, range, format)
    .replace(/^(?:[^\S\n]*\n)+/, '')
    .trimEnd()
}
