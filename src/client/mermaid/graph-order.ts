import { clusterAt, type LayerItem } from './graph'

const sweeps = 24

function mean(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function numberComponents(items: LayerItem[]) {
  const byGroup = Map.groupBy(
    items.filter(({ groupPath }) => groupPath.length),
    ({ groupPath }) => groupPath[0],
  )
  let component = 0
  for (const start of items) {
    if (start.component >= 0) continue
    const pending = [start]
    start.component = component
    for (const item of pending)
      for (const next of [...item.before, ...item.after, ...(byGroup.get(item.groupPath[0]) ?? [])])
        if (next.component < 0) {
          next.component = component
          pending.push(next)
        }
    component++
  }
}

function depthFirst(items: LayerItem[]) {
  const seen = new Set<LayerItem>()
  function visit(item: LayerItem) {
    if (seen.has(item)) return
    seen.add(item)
    for (const next of item.after) visit(next)
  }
  for (const item of items) if (!item.before.length) visit(item)
  for (const item of items) visit(item)
  return [...seen]
}

function crossingsBetween(upper: LayerItem[], position: Map<LayerItem, number>) {
  const segments = upper.flatMap((item) =>
    item.after.map((next) => [position.get(item)!, position.get(next)!]),
  )
  let crossings = 0
  for (const [i, [start, end]] of segments.entries())
    for (const [otherStart, otherEnd] of segments.slice(i + 1))
      if ((start - otherStart) * (end - otherEnd) < 0) crossings++
  return crossings
}

export function orderLayers(items: LayerItem[], layerCount: number) {
  numberComponents(items)
  const visited = depthFirst(items)
  let layers = Array.from({ length: layerCount }, (_, layer) =>
    visited.filter((item) => item.layer === layer),
  )
  const position = new Map<LayerItem, number>()
  let groupPosition = new Map<string, number>()

  function place(layer: LayerItem[]) {
    for (const [i, item] of layer.entries()) position.set(item, (i + 0.5) / layer.length)
  }

  function placeGroups() {
    const wanted = new Map<string, number[]>()
    for (const item of items)
      for (const [depth, group] of item.groupPath.entries()) {
        const outside = [...item.before, ...item.after].filter(
          ({ groupPath }) => groupPath[depth] !== group,
        )
        const positions = (outside.length ? outside : [item]).map((other) => position.get(other)!)
        wanted.set(group, [...(wanted.get(group) ?? []), mean(positions)])
      }
    groupPosition = new Map([...wanted].map(([group, positions]) => [group, mean(positions)]))
  }

  function arranged(
    layer: LayerItem[],
    wanted: (item: LayerItem) => number,
    depth = 0,
  ): LayerItem[] {
    const clusters = [...Map.groupBy(layer, (item) => clusterAt(item, depth))].map(
      ([key, members]) => ({
        group: typeof key === 'string' ? key : undefined,
        members,
        component: members[0].component,
        wanted: mean(members.map(wanted)),
      }),
    )
    clusters.sort((a, b) => a.component - b.component || a.wanted - b.wanted)
    const grouped = clusters
      .filter(({ group }) => group)
      .sort(
        (a, b) =>
          a.component - b.component || groupPosition.get(a.group!)! - groupPosition.get(b.group!)!,
      )
      .values()
    return clusters
      .map((cluster) => (cluster.group ? grouped.next().value! : cluster))
      .flatMap(({ group, members }) => (group ? arranged(members, wanted, depth + 1) : members))
  }

  const crossings = () => layers.reduce((sum, layer) => sum + crossingsBetween(layer, position), 0)

  for (const layer of layers) place(layer)
  placeGroups()
  layers = layers.map((layer) => arranged(layer, (item) => position.get(item)!))
  for (const layer of layers) place(layer)

  let best = [...layers]
  let fewest = crossings()
  for (let sweep = 0; sweep < sweeps && fewest; sweep++) {
    const downward = sweep % 2 === 0
    placeGroups()
    for (let step = 0; step < layerCount; step++) {
      const index = downward ? step : layerCount - 1 - step
      layers[index] = arranged(layers[index], (item) => {
        const fixed = downward ? item.before : item.after
        return fixed.length ? mean(fixed.map((other) => position.get(other)!)) : position.get(item)!
      })
      place(layers[index])
    }
    const count = crossings()
    if (count < fewest) {
      fewest = count
      best = [...layers]
    }
  }
  return best
}
