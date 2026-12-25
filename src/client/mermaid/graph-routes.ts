import {
  acrossOf,
  alongOf,
  groupPadding,
  rangeAround,
  type Graph,
  type GraphEdge,
  type GraphNode,
  type Range,
} from './graph'
import { loopExtent, type Link, type NodeItem } from './graph-items'

export type Point = { x: number; y: number }
export type RouteEnd = Point & { towardX: number; towardY: number }
export type Route = { path: string; start: RouteEnd; end: RouteEnd; label?: Point }
type Spot = { across: number; along: number }
type Side = 'upper' | 'lower'

const narrowestPortGap = 14

function outlineInset({ outline }: GraphNode, across: number, along: number, offset: number) {
  if (outline === 'diamond') return (along / 2) * (Math.abs(offset) / (across / 2))
  if (outline === 'circle') return along / 2 - Math.sqrt((along / 2) ** 2 - offset ** 2)
  return 0
}

function slopesOf(spots: Spot[]) {
  const secants = spots
    .slice(1)
    .map(({ across, along }, i) => (across - spots[i].across) / (along - spots[i].along || 1))
  return spots.map((_, i) => {
    const [before, after] = [secants[i - 1] ?? 0, secants[i] ?? 0]
    return before * after > 0 ? (2 * before * after) / (before + after) : 0
  })
}

export function createRouter(
  graph: Graph,
  nodeItems: Map<string, NodeItem>,
  links: Link[],
  layerRanges: Range[],
  groupAlong: Map<string, Range>,
  groupAcross: Map<string, Range>,
  point: (spot: Spot) => Point,
) {
  const { horizontal, straightEnd } = graph
  const portGap = Math.max(narrowestPortGap, straightEnd)
  const toLower = horizontal ? { towardX: 1, towardY: 0 } : { towardX: 0, towardY: 1 }
  const toUpper = horizontal ? { towardX: -1, towardY: 0 } : { towardX: 0, towardY: -1 }
  const toNode = horizontal ? { towardX: 0, towardY: -1 } : { towardX: -1, towardY: 0 }

  function written(spot: Spot) {
    const { x, y } = point(spot)
    return `${x} ${y}`
  }

  function smooth(spots: Spot[]) {
    const slopes = slopesOf(spots)
    return spots
      .map((spot, i) => {
        if (!i) return `M${written(spot)}`
        const from = spots[i - 1]
        if (Math.abs(from.across - spot.across) < 0.5) return `L${written(spot)}`
        const handle = (spot.along - from.along) / (slopes[i - 1] || slopes[i] ? 3 : 2)
        const leaving = {
          across: from.across + slopes[i - 1] * handle,
          along: from.along + handle,
        }
        const arriving = { across: spot.across - slopes[i] * handle, along: spot.along - handle }
        return `C${written(leaving)} ${written(arriving)} ${written(spot)}`
      })
      .join('')
  }

  function nodeAlong({ layer, node }: NodeItem) {
    const { start, end } = layerRanges[layer]
    return rangeAround((start + end) / 2, alongOf(graph, node))
  }

  const nearestStep = (link: Link, side: Side) => link.steps.at(side === 'upper' ? 0 : -1)!

  const ports = { upper: new Map<Link, number>(), lower: new Map<Link, number>() }
  for (const { node, center } of nodeItems.values())
    for (const side of ['upper', 'lower'] as const) {
      const attached = links
        .filter((link) => link[side] === node.id)
        .sort((a, b) => nearestStep(a, side).center - nearestStep(b, side).center)
      const gap = Math.min(portGap, (acrossOf(graph, node) * 0.5) / attached.length)
      const straight = attached.findIndex(
        (link) => Math.abs(nearestStep(link, side).center - center) < 1,
      )
      const middle = straight < 0 ? (attached.length - 1) / 2 : straight
      for (const [i, link] of attached.entries()) ports[side].set(link, (i - middle) * gap)
    }

  function attach(link: Link, side: Side): Spot & { bandEdge: number } {
    const edge = side === 'upper' ? 'end' : 'start'
    const item = nodeItems.get(link[side])
    if (!item) {
      const { start, end } = groupAcross.get(link[side])!
      const wanted = nearestStep(link, side).center
      const along = groupAlong.get(link[side])![edge]
      return {
        across: Math.min(Math.max(wanted, start + groupPadding), end - groupPadding),
        along,
        bandEdge: along,
      }
    }
    const { node, center, layer } = item
    const offset = ports[side].get(link)!
    const inset = outlineInset(node, acrossOf(graph, node), alongOf(graph, node), offset)
    return {
      across: center + offset,
      along: nodeAlong(item)[edge] + (side === 'upper' ? -inset : inset),
      bandEdge: layerRanges[layer][edge],
    }
  }

  function linkRoute(link: Link): Route {
    const upper = attach(link, 'upper')
    const lower = attach(link, 'lower')
    const pieces: Spot[][] = [
      [upper, { ...upper, along: Math.max(upper.bandEdge, upper.along + straightEnd) }],
    ]
    let label: Point | undefined
    for (const step of link.steps) {
      const across = step.center
      const { start, end } = layerRanges[step.layer]
      if (step === link.labelStep) {
        const middle = (start + end) / 2
        const hidden = rangeAround(middle, step.along)
        label = point({ across, along: middle })
        pieces.at(-1)!.push({ across, along: start }, { across, along: hidden.start })
        pieces.push([
          { across, along: hidden.end },
          { across, along: end },
        ])
      } else {
        pieces.at(-1)!.push({ across, along: start })
        if (end > start) pieces.at(-1)!.push({ across, along: end })
      }
    }
    pieces
      .at(-1)!
      .push({ ...lower, along: Math.min(lower.bandEdge, lower.along - straightEnd) }, lower)
    const path = pieces.map(smooth).join('')
    const upperEnd = { ...point(upper), ...toUpper }
    const lowerEnd = { ...point(lower), ...toLower }
    return link.reversed
      ? { path, label, start: lowerEnd, end: upperEnd }
      : { path, label, start: upperEnd, end: lowerEnd }
  }

  function loopRoute(edge: GraphEdge): Route {
    const item = nodeItems.get(edge.from)!
    const { node, center, loops } = item
    const { start, end } = nodeAlong(item)
    const middle = (start + end) / 2
    const spread = Math.min(12, alongOf(graph, node) / 4)
    const side = center + acrossOf(graph, node) / 2
    const inset = outlineInset(node, alongOf(graph, node), acrossOf(graph, node), spread)
    const outer = loops
      .slice(0, loops.indexOf(edge) + 1)
      .reduce((sum, loop) => sum + loopExtent(graph, loop), side)
    const labelAcross = edge.label ? acrossOf(graph, edge.label) : 0
    const bend = side + straightEnd
    const reach = bend + (outer - labelAcross - 6 - bend) / 0.75
    const [first, last] = [middle - spread, middle + spread]
    const path =
      `M${written({ across: side - inset, along: first })}L${written({ across: bend, along: first })}` +
      `C${written({ across: reach, along: first })} ${written({ across: reach, along: last })} ` +
      `${written({ across: bend, along: last })}L${written({ across: side - inset, along: last })}`
    return {
      path,
      start: { ...point({ across: side - inset, along: first }), ...toNode },
      end: { ...point({ across: side - inset, along: last }), ...toNode },
      label: edge.label && point({ across: outer - labelAcross / 2, along: middle }),
    }
  }

  return { linkRoute, loopRoute, nodeAlong }
}
