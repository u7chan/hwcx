import {
  acrossOf,
  groupPaths,
  mostEdges,
  mostNodes,
  rangeAround,
  type Box,
  type Graph,
  type Range,
} from './graph'
import { placeAcross } from './graph-coordinates'
import { buildItems } from './graph-items'
import { orderLayers } from './graph-order'
import { covering, rangesAcross, rangesAlong } from './graph-ranges'
import { createRouter } from './graph-routes'

const margin = 12

function rounded(value: number) {
  return Math.round(value * 10) / 10
}

export function layoutGraph(graph: Graph) {
  const { nodes, edges, groups, horizontal } = graph
  if (!nodes.length || nodes.length > mostNodes) return
  if (edges.length > mostEdges || groups.length > mostNodes) return
  const built = buildItems(graph, groupPaths(groups))
  if (!built) return
  const { items, nodeItems, groupLayers, links } = built
  const layerCount = Math.max(...items.map(({ layer }) => layer)) + 1
  const layers = orderLayers(items, layerCount)
  placeAcross(layers, groups, horizontal)

  const { ofLayers, ofGroups: groupAlong } = rangesAlong(graph, layers, groupLayers)
  const groupAcross = rangesAcross(graph, items)
  const across = covering([
    ...items.map((item) => rangeAround(item.center, item.across)),
    ...groupAcross.values(),
  ])
  const along = covering([...ofLayers, ...groupAlong.values()])

  function point(spot: { across: number; along: number }) {
    const fromStart = rounded(spot.across - across.start + margin)
    const fromTop = rounded(spot.along - along.start + margin)
    return horizontal ? { x: fromTop, y: fromStart } : { x: fromStart, y: fromTop }
  }

  function boxOf(acrossRange: Range, alongRange: Range): Box {
    const { x, y } = point({ across: acrossRange.start, along: alongRange.start })
    const end = point({ across: acrossRange.end, along: alongRange.end })
    return { x, y, width: rounded(end.x - x), height: rounded(end.y - y) }
  }

  const { linkRoute, loopRoute, nodeAlong } = createRouter(
    graph,
    nodeItems,
    [...links.values()],
    ofLayers,
    groupAlong,
    groupAcross,
    point,
  )
  const corner = point({ across: across.end, along: along.end })
  return {
    width: Math.ceil(corner.x + margin),
    height: Math.ceil(corner.y + margin),
    nodes: new Map(
      [...nodeItems].map(([id, item]) => [
        id,
        boxOf(rangeAround(item.center, acrossOf(graph, item.node)), nodeAlong(item)),
      ]),
    ),
    groups: new Map(groups.map(({ id }) => [id, boxOf(groupAcross.get(id)!, groupAlong.get(id)!)])),
    routes: edges.map((edge) => {
      const link = links.get(edge)
      return link ? linkRoute(link) : loopRoute(edge)
    }),
  }
}
