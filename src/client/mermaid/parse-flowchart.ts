import { mostEdges } from './graph'
import { labelLines } from './label'
import { statements, stylingStatement } from './statements'

export type NodeShape =
  | 'rect'
  | 'round'
  | 'stadium'
  | 'subroutine'
  | 'cylinder'
  | 'circle'
  | 'diamond'
  | 'hexagon'
  | 'slanted'
export type Head = 'none' | 'arrow' | 'circle' | 'cross'
export type FlowNode = { id: string; label: string[]; shape: NodeShape; group?: string }
export type FlowEdge = {
  from: string
  to: string
  label: string[]
  line: 'solid' | 'dotted' | 'thick'
  startHead: Head
  endHead: Head
}
export type FlowGroup = { id: string; label: string[]; parent?: string }
export type Flowchart = {
  horizontal: boolean
  nodes: FlowNode[]
  edges: FlowEdge[]
  groups: FlowGroup[]
}

const header = /^(?:flowchart|graph)(?:\s+(TB|TD|LR))?\s*;?$/
const nodeId = /[\p{L}\p{N}_]+(?:[-.][\p{L}\p{N}_]+)*/uy
const className = /:::[\w-]+/y
const ampersand = /\s*&\s*/y
const blank = /\s*/y
const pipedLabel = /\s*\|\s*("[^"]*"|[^|]*?)\s*\|/y
const links: { line: FlowEdge['line']; plain: RegExp; labeled: RegExp }[] = [
  {
    line: 'solid',
    plain: /([<xo](?=-))?-{2,}(?:(>|[xo](?=[\s|]))|(?<=---))/y,
    labeled: /([<xo](?=-))?--\s*("[^"]*"|[^\s-].*?)\s*(?:-{2,}([>xo])|-{3,})/y,
  },
  {
    line: 'thick',
    plain: /([<xo](?==))?={2,}(?:(>|[xo](?=[\s|]))|(?<====))/y,
    labeled: /([<xo](?==))?==\s*("[^"]*"|[^\s=].*?)\s*(?:={2,}([>xo])|={3,})/y,
  },
  {
    line: 'dotted',
    plain: /([<xo](?=-))?-\.+-(>|[xo](?=[\s|]))?/y,
    labeled: /([<xo](?=-))?-\.\s*("[^"]*"|[^\s.-].*?)\s*\.+-([>xo])?/y,
  },
]

const shapes: [string, string, NodeShape][] = [
  ['([', '])', 'stadium'],
  ['[[', ']]', 'subroutine'],
  ['[(', ')]', 'cylinder'],
  ['((', '))', 'circle'],
  ['{{', '}}', 'hexagon'],
  ['[/', '/]', 'slanted'],
  ['[', ']', 'rect'],
  ['(', ')', 'round'],
  ['{', '}', 'diamond'],
]

function escaped(text: string) {
  return text.replace(/[^\w\s]/g, '\\$&')
}

const shapePatterns = shapes.map(([open, close, shape]) => {
  const brackets = escaped(close.replace('/', ''))
  return {
    shape,
    pattern: new RegExp(
      `${escaped(open)}\\s*("[^"]*"|[^"${brackets}]+?)\\s*${escaped(close)}`,
      'y',
    ),
  }
})

const heads: Record<string, Head> = { '<': 'arrow', '>': 'arrow', x: 'cross', o: 'circle' }

function headOf(mark?: string) {
  return mark ? heads[mark] : 'none'
}

function scanner(source: string) {
  let position = 0
  return {
    read(pattern: RegExp) {
      pattern.lastIndex = position
      const match = pattern.exec(source)
      if (match) position = pattern.lastIndex
      return match
    },
    finished: () => position === source.length,
  }
}

type Scanner = ReturnType<typeof scanner>

function readLink(source: Scanner): Omit<FlowEdge, 'from' | 'to'> | undefined {
  for (const { line, plain, labeled } of links) {
    const unlabeled = source.read(plain)
    if (unlabeled) {
      const [, start, end] = unlabeled
      const label = source.read(pipedLabel)?.[1] ?? ''
      return { label: labelLines(label), line, startHead: headOf(start), endHead: headOf(end) }
    }
    const withText = source.read(labeled)
    if (withText) {
      const [, start, label, end] = withText
      return { label: labelLines(label), line, startHead: headOf(start), endHead: headOf(end) }
    }
  }
}

function subgraphOf(source: string, index: number, parent?: string): FlowGroup {
  const titled = /^([^\s["]+)\s*\[(.+)\]$/.exec(source)
  const [id, title] = titled
    ? [titled[1], titled[2]]
    : [/^[^\s"]+$/.test(source) ? source : `subgraph ${index}`, source]
  return { id, label: labelLines(title), parent }
}

export function parseFlowchart(text: string): Flowchart | undefined {
  const [first = '', ...lines] = statements(text)
  const direction = header.exec(first)
  if (!direction) return
  const nodes = new Map<string, FlowNode>()
  const edges: FlowEdge[] = []
  const groups: FlowGroup[] = []
  const openGroups: string[] = []

  function readNode(source: Scanner) {
    const id = source.read(nodeId)?.[0]
    if (!id) return
    const node = nodes.get(id) ?? { id, label: [id], shape: 'rect' }
    nodes.set(id, node)
    node.group ??= openGroups.at(-1)
    for (const { shape, pattern } of shapePatterns) {
      const label = source.read(pattern)
      if (!label) continue
      node.label = labelLines(label[1])
      node.shape = shape
      break
    }
    source.read(className)
    return id
  }

  function readNodes(source: Scanner) {
    const ids: string[] = []
    do {
      const id = readNode(source)
      if (!id) return
      ids.push(id)
    } while (source.read(ampersand))
    source.read(blank)
    return ids
  }

  function readChain(line: string) {
    const source = scanner(line)
    let from = readNodes(source)
    if (!from) return false
    while (!source.finished()) {
      const link = readLink(source)
      source.read(blank)
      const to = link && readNodes(source)
      if (!to || edges.length + from.length * to.length > mostEdges) return false
      for (const start of from) for (const end of to) edges.push({ from: start, to: end, ...link })
      from = to
    }
    return true
  }

  for (const statement of lines) {
    const line = statement.replace(/\s*;$/, '')
    if (stylingStatement.test(line) || /^direction\s+(?:TB|TD|BT|LR|RL)$/.test(line)) continue
    const subgraph = /^subgraph\s+(.+)$/.exec(line)
    if (subgraph) {
      const group = subgraphOf(subgraph[1], groups.length, openGroups.at(-1))
      if (groups.some(({ id }) => id === group.id)) return
      groups.push(group)
      openGroups.push(group.id)
    } else if (line === 'end') {
      if (!openGroups.pop()) return
    } else if (!readChain(line)) return
  }
  if (openGroups.length) return
  for (const { id } of groups) nodes.delete(id)
  return {
    horizontal: direction[1] === 'LR',
    nodes: [...nodes.values()],
    edges,
    groups,
  }
}
