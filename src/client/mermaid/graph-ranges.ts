import {
  groupPadding,
  groupTitleHeight,
  rangeAround,
  type Graph,
  type GraphGroup,
  type LayerItem,
  type Range,
} from './graph'

const bendLength = 20

export function covering(ranges: Range[]): Range {
  return {
    start: Math.min(...ranges.map(({ start }) => start)),
    end: Math.max(...ranges.map(({ end }) => end)),
  }
}

function childrenOf(groups: GraphGroup[], id: string) {
  return groups.filter(({ parent }) => parent === id)
}

export function rangesAlong(
  { groups, horizontal, straightEnd }: Graph,
  layers: LayerItem[][],
  groupLayers: Map<string, Range>,
) {
  const titlePadding = horizontal ? 0 : groupTitleHeight

  function padding(id: string, side: 'start' | 'end'): number {
    const edge = groupLayers.get(id)![side]
    const nested = childrenOf(groups, id)
      .filter((child) => groupLayers.get(child.id)![side] === edge)
      .map((child) => padding(child.id, side))
    return groupPadding + (side === 'start' ? titlePadding : 0) + Math.max(0, ...nested)
  }

  function widestPadding(layer: number, side: 'start' | 'end') {
    const touching = groups.filter(({ id }) => groupLayers.get(id)![side] === layer)
    return Math.max(0, ...touching.map(({ id }) => padding(id, side)))
  }

  const ofLayers: Range[] = []
  const ofGroups = new Map<string, Range>()
  let cursor = 0
  for (const [layer, items] of layers.entries()) {
    const start = cursor + widestPadding(layer, 'start')
    const end = start + Math.max(0, ...items.map(({ along }) => along))
    ofLayers.push({ start, end })
    cursor = end + widestPadding(layer, 'end')
    for (const { id, titleWidth } of groups) {
      const spanned = groupLayers.get(id)!
      if (spanned.end !== layer) continue
      const groupStart = ofLayers[spanned.start].start - padding(id, 'start')
      const titleEnd = horizontal ? groupStart + titleWidth + groupPadding * 2 : 0
      const groupEnd = Math.max(end + padding(id, 'end'), titleEnd)
      ofGroups.set(id, { start: groupStart, end: groupEnd })
      cursor = Math.max(cursor, groupEnd)
    }
    cursor += bendLength + straightEnd
  }
  return { ofLayers, ofGroups }
}

export function rangesAcross({ groups, horizontal }: Graph, items: LayerItem[]) {
  const ofGroups = new Map<string, Range>()
  function measure({ id, titleWidth }: GraphGroup): Range {
    const inside = covering([
      ...items
        .filter(({ groupPath }) => groupPath.at(-1) === id)
        .map(({ center, across }) => rangeAround(center, across)),
      ...childrenOf(groups, id).map(measure),
    ])
    const start = inside.start - groupPadding - (horizontal ? groupTitleHeight : 0)
    const titleEnd = horizontal ? start : start + titleWidth + groupPadding * 2
    const range = { start, end: Math.max(inside.end + groupPadding, titleEnd) }
    ofGroups.set(id, range)
    return range
  }
  for (const group of groups) if (!group.parent) measure(group)
  return ofGroups
}
