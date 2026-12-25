export type Size = { width: number; height: number }
export type Box = Size & { x: number; y: number }
export type Range = { start: number; end: number }
export type GraphNode = Size & { id: string; group?: string; outline?: 'diamond' | 'circle' }
export type GraphEdge = { from: string; to: string; label?: Size }
export type GraphGroup = { id: string; parent?: string; titleWidth: number }
export type Graph = {
  nodes: GraphNode[]
  edges: GraphEdge[]
  groups: GraphGroup[]
  horizontal: boolean
  straightEnd: number
}

export type LayerItem = {
  layer: number
  line: boolean
  across: number
  along: number
  groupPath: string[]
  before: LayerItem[]
  after: LayerItem[]
  center: number
  component: number
}

export const mostNodes = 200
export const mostEdges = 300
export const heaviestLayout = 2000
export const groupPadding = 14
export const groupTitleHeight = 26

export function groupPaths(groups: GraphGroup[]) {
  const parents = new Map(groups.map(({ id, parent }) => [id, parent]))
  return new Map(
    groups.map(({ id }) => {
      const path = [id]
      for (let parent = parents.get(id); parent; parent = parents.get(parent)) path.unshift(parent)
      return [id, path]
    }),
  )
}

export function layoutWeight(items: LayerItem[]) {
  return items.reduce((sum, { groupPath }) => sum + 1 + groupPath.length, 0)
}

export function clusterAt(item: LayerItem, depth: number): LayerItem | string {
  return item.groupPath.at(depth) ?? item
}

export function alongOf({ horizontal }: Graph, { width, height }: Size) {
  return horizontal ? width : height
}

export function acrossOf({ horizontal }: Graph, { width, height }: Size) {
  return horizontal ? height : width
}

export function rangeAround(center: number, length: number): Range {
  return { start: center - length / 2, end: center + length / 2 }
}
