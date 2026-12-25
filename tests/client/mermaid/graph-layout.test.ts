import { expect, test } from 'bun:test'
import { layoutGraph } from '../../../src/client/mermaid/graph-layout'

function chainWithNestedLinks(length: number) {
  const id = (i: number) => `n${i}`
  const nodes = Array.from({ length }, (_, i) => ({ id: id(i), width: 40, height: 20 }))
  const chain = nodes.slice(1).map((_, i) => ({ from: id(i), to: id(i + 1) }))
  const nested = Array.from({ length: length / 2 - 1 }, (_, i) => ({
    from: id(i),
    to: id(length - 1 - i),
  }))
  return { nodes, edges: [...chain, ...nested], groups: [], horizontal: false, straightEnd: 8 }
}

test('graphs whose long edges need too many layout items are refused', () => {
  expect(layoutGraph(chainWithNestedLinks(20))?.nodes.size).toBe(20)
  expect(layoutGraph(chainWithNestedLinks(120))).toBeUndefined()
})

test('deeply nested groups count toward the layout size', () => {
  const nestedChain = (depth: number) => ({
    ...chainWithNestedLinks(20),
    nodes: chainWithNestedLinks(20).nodes.map((node) => ({ ...node, group: `g${depth - 1}` })),
    groups: Array.from({ length: depth }, (_, i) => ({
      id: `g${i}`,
      parent: i ? `g${i - 1}` : undefined,
      titleWidth: 20,
    })),
  })
  expect(layoutGraph(nestedChain(3))?.groups.size).toBe(3)
  expect(layoutGraph(nestedChain(150))).toBeUndefined()
})
