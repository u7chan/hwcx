import {
  acrossOf,
  alongOf,
  heaviestLayout,
  layoutWeight,
  type Graph,
  type GraphEdge,
  type GraphNode,
  type LayerItem,
  type Range,
  type Size,
} from './graph'
import { assignLayers } from './graph-layers'

export type NodeItem = LayerItem & { node: GraphNode; loops: GraphEdge[] }
export type Link = {
  reversed: boolean
  upper: string
  lower: string
  steps: LayerItem[]
  labelStep?: LayerItem
}
type LinkEnd = { layer: number; items: LayerItem[]; groupPath: string[] }

const loopReach = 26

export function loopExtent(graph: Graph, { label }: GraphEdge) {
  return loopReach + graph.straightEnd + (label ? acrossOf(graph, label) : 0)
}

export function buildItems(graph: Graph, paths: Map<string, string[]>) {
  const { nodes, edges, groups } = graph
  const assigned = assignLayers(graph)
  if (!assigned) return
  const { layerOf, reversed } = assigned

  function newItem(layer: number, groupPath: string[], size?: Size): LayerItem {
    return {
      layer,
      groupPath,
      line: true,
      across: size ? acrossOf(graph, size) : 0,
      along: size ? alongOf(graph, size) : 0,
      before: [],
      after: [],
      center: 0,
      component: -1,
    }
  }

  const nodeItems = new Map<string, NodeItem>()
  for (const node of nodes) {
    const loops = edges.filter(({ from, to }) => from === node.id && to === node.id)
    const item = newItem(layerOf(node.id), node.group ? paths.get(node.group)! : [], node)
    const across = loops.reduce((sum, loop) => sum + 2 * loopExtent(graph, loop), item.across)
    const along = Math.max(
      item.along,
      ...loops.map(({ label }) => (label ? alongOf(graph, label) : 0)),
    )
    nodeItems.set(node.id, { ...item, across, along, line: false, node, loops })
  }
  const items: LayerItem[] = [...nodeItems.values()]

  const groupLayers = new Map<string, Range>()
  for (const { layer, groupPath } of nodeItems.values())
    for (const group of groupPath) {
      const { start, end } = groupLayers.get(group) ?? { start: layer, end: layer }
      groupLayers.set(group, { start: Math.min(start, layer), end: Math.max(end, layer) })
    }
  if (groups.some(({ id }) => !groupLayers.has(id))) return

  function linkEnd(id: string, side: 'start' | 'end'): LinkEnd {
    const item = nodeItems.get(id)
    if (item) return { layer: item.layer, items: [item], groupPath: item.groupPath }
    const layer = groupLayers.get(id)![side]
    return {
      layer,
      items: [...nodeItems.values()].filter(
        (member) => member.layer === layer && member.groupPath.includes(id),
      ),
      groupPath: paths.get(id)!.slice(0, -1),
    }
  }

  function groupPathBetween(upper: LinkEnd, lower: LinkEnd, layer: number) {
    const different = upper.groupPath.findIndex((group, depth) => group !== lower.groupPath[depth])
    const shared = different < 0 ? upper.groupPath.length : different
    const leaving = upper.groupPath.findLastIndex(
      (group, depth) => depth >= shared && groupLayers.get(group)!.end >= layer,
    )
    if (leaving >= 0) return upper.groupPath.slice(0, leaving + 1)
    const entering = lower.groupPath.findLastIndex(
      (group, depth) => depth >= shared && groupLayers.get(group)!.start <= layer,
    )
    return lower.groupPath.slice(0, entering < 0 ? shared : entering + 1)
  }

  function connect(upper: LayerItem, lower: LayerItem) {
    upper.after.push(lower)
    lower.before.push(upper)
  }

  const links = new Map<GraphEdge, Link>()
  for (const edge of edges) {
    if (edge.from === edge.to) continue
    const isReversed = reversed.has(edge)
    const [upperId, lowerId] = isReversed ? [edge.to, edge.from] : [edge.from, edge.to]
    const upper = linkEnd(upperId, 'end')
    const lower = linkEnd(lowerId, 'start')
    const layersBetween = lower.layer - upper.layer - 1
    if (layersBetween < 1 || items.length + layersBetween > heaviestLayout) return
    const labelLayer = isReversed ? lower.layer - 1 : upper.layer + 1
    const steps: LayerItem[] = []
    for (let layer = upper.layer + 1; layer < lower.layer; layer++)
      steps.push(
        newItem(
          layer,
          groupPathBetween(upper, lower, layer),
          layer === labelLayer ? edge.label : undefined,
        ),
      )
    for (const item of upper.items) connect(item, steps[0])
    for (const [i, step] of steps.slice(1).entries()) connect(steps[i], step)
    for (const item of lower.items) connect(steps.at(-1)!, item)
    items.push(...steps)
    links.set(edge, {
      reversed: isReversed,
      upper: upperId,
      lower: lowerId,
      steps,
      labelStep: edge.label && steps.find(({ layer }) => layer === labelLayer),
    })
  }

  if (layoutWeight(items) > heaviestLayout) return
  for (const [group, { start, end }] of groupLayers) {
    const occupied = new Set(
      items.filter(({ groupPath }) => groupPath.includes(group)).map(({ layer }) => layer),
    )
    for (let layer = start; layer <= end; layer++)
      if (!occupied.has(layer)) items.push(newItem(layer, paths.get(group)!))
    if (items.length > heaviestLayout) return
  }
  if (layoutWeight(items) > heaviestLayout) return

  return { items, nodeItems, groupLayers, links }
}
