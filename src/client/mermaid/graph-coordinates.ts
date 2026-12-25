import { clusterAt, groupPadding, groupTitleHeight, type GraphGroup, type LayerItem } from './graph'

type Separation = { left: number; right: number; distance: number }
type Pull = { a: number; b: number; weight: number }
type Edge = { variable: number; offset: number }

const settleRounds = 300
const projectionsPerRound = 6
const straightenWithin = 20
const blockGap = 28
const lineGap = 18

function separationsOf(
  layers: LayerItem[][],
  variables: Map<LayerItem | string, number>,
  groups: Map<string, GraphGroup>,
  horizontal: boolean,
) {
  const separations: Separation[] = []
  const paddingBefore = horizontal ? groupPadding + groupTitleHeight : groupPadding

  function separate(left: Edge, right: Edge, gap: number) {
    separations.push({
      left: left.variable,
      right: right.variable,
      distance: left.offset + gap - right.offset,
    })
  }

  function arrange(layer: LayerItem[], depth: number, group?: string) {
    let previous: { end: Edge; gap: number } | undefined
    for (const [key, members] of Map.groupBy(layer, (item) => clusterAt(item, depth))) {
      const nested = typeof key === 'string'
      const start = nested
        ? { variable: variables.get(`${key}:start`)!, offset: 0 }
        : { variable: variables.get(key)!, offset: -key.across / 2 }
      const end = nested
        ? { variable: variables.get(`${key}:end`)!, offset: 0 }
        : { variable: variables.get(key)!, offset: key.across / 2 }
      const gap = !nested && key.line ? lineGap : blockGap
      if (previous) separate(previous.end, start, Math.min(previous.gap, gap))
      else if (group)
        separate({ variable: variables.get(`${group}:start`)!, offset: 0 }, start, paddingBefore)
      if (nested) arrange(members, depth + 1, key)
      previous = { end, gap }
    }
    if (previous && group)
      separate(previous.end, { variable: variables.get(`${group}:end`)!, offset: 0 }, groupPadding)
  }

  for (const layer of layers) arrange(layer, 0)
  if (!horizontal)
    for (const { id, titleWidth } of groups.values())
      separations.push({
        left: variables.get(`${id}:start`)!,
        right: variables.get(`${id}:end`)!,
        distance: titleWidth + groupPadding * 2,
      })
  return separations
}

function satisfy(centers: number[], separations: Separation[]) {
  for (let round = 0; round < centers.length; round++) {
    let moved = false
    for (const { left, right, distance } of separations)
      if (centers[right] < centers[left] + distance - 0.01) {
        centers[right] = centers[left] + distance
        moved = true
      }
    if (!moved) return
  }
}

function settle(centers: number[], separations: Separation[], pulls: Pull[]) {
  for (let round = 0; round < settleRounds; round++) {
    const sums = centers.map(() => 0)
    const weights = centers.map(() => 0)
    for (const { a, b, weight } of pulls) {
      sums[a] += centers[b] * weight
      sums[b] += centers[a] * weight
      weights[a] += weight
      weights[b] += weight
    }
    for (const i of centers.keys())
      if (weights[i]) centers[i] += (sums[i] / weights[i] - centers[i]) * 0.6
    for (let i = 0; i < projectionsPerRound; i++)
      for (const { left, right, distance } of separations) {
        const overlap = centers[left] + distance - centers[right]
        if (overlap <= 0) continue
        centers[left] -= overlap / 2
        centers[right] += overlap / 2
      }
  }
}

function straighten(centers: number[], separations: Separation[], pulls: Pull[]) {
  const block = centers.map((_, i) => i)
  const members = centers.map((_, i) => [i])
  const following = centers.map((): number[] => [])
  for (const { left, right } of separations) following[left].push(right)

  function blocked(start: number, goal: number) {
    const pending = [start]
    const seen = new Set(pending)
    for (const current of pending)
      for (const variable of following[current]) {
        const next = block[variable]
        if (next === goal) return true
        if (seen.has(next)) continue
        seen.add(next)
        pending.push(next)
      }
    return false
  }

  const candidates = pulls
    .map((pull) => ({ ...pull, distance: Math.abs(centers[pull.a] - centers[pull.b]) }))
    .filter(({ distance }) => distance < straightenWithin)
    .sort((a, b) => b.weight - a.weight || a.distance - b.distance)
  for (const { a, b } of candidates) {
    const [kept, merged] = [block[a], block[b]]
    if (kept === merged || blocked(kept, merged) || blocked(merged, kept)) continue
    for (const variable of members[merged]) block[variable] = kept
    members[kept].push(...members[merged])
    following[kept].push(...following[merged])
  }
  return block
}

export function placeAcross(layers: LayerItem[][], groupList: GraphGroup[], horizontal: boolean) {
  const items = layers.flat()
  const groups = new Map(groupList.map((group) => [group.id, group]))
  const variables = new Map<LayerItem | string, number>()
  for (const item of items) variables.set(item, variables.size)
  for (const id of groups.keys())
    for (const side of ['start', 'end']) variables.set(`${id}:${side}`, variables.size)

  const separations = separationsOf(layers, variables, groups, horizontal)
  const pulls: Pull[] = items.flatMap((item) =>
    item.after.map((next) => ({
      a: variables.get(item)!,
      b: variables.get(next)!,
      weight: item.line && next.line ? 6 : item.line || next.line ? 2 : 1,
    })),
  )
  const groupPulls = groupList.map(({ id }) => ({
    a: variables.get(`${id}:start`)!,
    b: variables.get(`${id}:end`)!,
    weight: 0.2,
  }))

  const centers = Array.from(variables, () => 0)
  satisfy(centers, separations)
  for (const layer of layers) {
    const own = layer.map((item) => variables.get(item)!)
    const middle = (centers[own[0]] + centers[own.at(-1)!]) / 2
    for (const variable of own) centers[variable] -= middle
  }
  settle(centers, separations, [...pulls, ...groupPulls])

  const block = straighten(centers, separations, pulls)
  const inBlocks = separations.map(({ left, right, distance }) => ({
    left: block[left],
    right: block[right],
    distance,
  }))
  const between = [...pulls, ...groupPulls]
    .map(({ a, b, weight }) => ({ a: block[a], b: block[b], weight }))
    .filter(({ a, b }) => a !== b)
  settle(centers, inBlocks, between)
  satisfy(centers, inBlocks)
  for (const [item, variable] of variables)
    if (typeof item !== 'string') item.center = centers[block[variable]]
}
