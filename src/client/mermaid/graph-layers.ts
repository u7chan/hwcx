import type { Graph, GraphEdge } from './graph'

type Span = { from: string; to: string; layers: number }

export const layersPerStep = 2

export function assignLayers({ nodes, edges, groups }: Graph, paths: Map<string, string[]>) {
  const groupIds = new Set(groups.map(({ id }) => id))
  const topOf = (id: string) => (groupIds.has(id) ? `top:${id}` : id)
  const bottomOf = (id: string) => (groupIds.has(id) ? `bottom:${id}` : id)
  const spans: Span[] = nodes.flatMap(({ id, group }) =>
    (group ? paths.get(group)! : []).flatMap((ancestor) => [
      { from: topOf(ancestor), to: id, layers: 0 },
      { from: id, to: bottomOf(ancestor), layers: 0 },
    ]),
  )
  const containment = spans.length

  function reaches(start: string, goal: string) {
    const pending = [start]
    const seen = new Set(pending)
    for (const current of pending) {
      if (current === goal) return true
      for (const { from, to } of spans)
        if (from === current && !seen.has(to)) {
          seen.add(to)
          pending.push(to)
        }
    }
    return false
  }

  const touchesGroup = ({ from, to }: GraphEdge) => groupIds.has(from) || groupIds.has(to)
  const groupEdgesFirst = [
    ...edges.filter(touchesGroup),
    ...edges.filter((edge) => !touchesGroup(edge)),
  ]
  const reversed = new Set<GraphEdge>()
  for (const edge of groupEdgesFirst) {
    if (edge.from === edge.to) {
      if (groupIds.has(edge.from)) return
      continue
    }
    if (!reaches(topOf(edge.to), bottomOf(edge.from)))
      spans.push({ from: bottomOf(edge.from), to: topOf(edge.to), layers: layersPerStep })
    else if (!reaches(topOf(edge.from), bottomOf(edge.to))) {
      spans.push({ from: bottomOf(edge.to), to: topOf(edge.from), layers: layersPerStep })
      reversed.add(edge)
    } else return
  }

  const layers = new Map<string, number>()
  const layerOf = (id: string) => layers.get(id) ?? 0
  function pushDown() {
    let moved = true
    while (moved) {
      moved = false
      for (const { from, to, layers: distance } of spans)
        if (layerOf(to) < layerOf(from) + distance) {
          layers.set(to, layerOf(from) + distance)
          moved = true
        }
    }
  }
  pushDown()

  const linked = spans.slice(containment)
  const connected = new Set(linked.flatMap(({ from, to }) => [from, to]))
  for (const { id } of nodes) {
    const next = linked.filter(({ from }) => from === id)
    if (next.length && !linked.some(({ to }) => to === id))
      layers.set(
        id,
        Math.max(layerOf(id), Math.min(...next.map((span) => layerOf(span.to) - span.layers))),
      )
  }
  for (const { id, group } of nodes) {
    if (!group || connected.has(id)) continue
    const siblings = nodes.filter((node) => node.group === group && connected.has(node.id))
    if (siblings.length) layers.set(id, Math.min(...siblings.map((sibling) => layerOf(sibling.id))))
  }
  pushDown()
  return { layerOf, reversed }
}
