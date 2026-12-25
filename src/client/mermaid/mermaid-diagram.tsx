import { type Child, useMemo } from 'hono/jsx'
import { CopyButton } from '../projects/copy-button'
import { ErDrawing, planEr } from './er'
import { FlowchartDrawing, planFlowchart } from './flowchart'
import { parseEr } from './parse-er'
import { parseFlowchart } from './parse-flowchart'
import { parseSequence } from './parse-sequence'
import { SequenceDrawing } from './sequence'
import { planSequence } from './sequence-layout'
import './mermaid-diagram.css'

const longestSource = 20_000

function planDiagram(source: string) {
  if (source.length > longestSource) return
  const flowchart = parseFlowchart(source)
  if (flowchart) return planFlowchart(flowchart)
  const sequence = parseSequence(source)
  if (sequence) return planSequence(sequence)
  const relations = parseEr(source)
  return relations && planEr(relations)
}

export function MermaidDiagram({
  source,
  style,
  fallback,
}: {
  source: string
  style?: Record<string, string>
  fallback: Child
}) {
  const plan = useMemo(() => planDiagram(source), [source])
  if (!plan) return <>{fallback}</>
  const { width, height } = plan
  return (
    <div class="code-block mermaid-diagram" data-mermaid-source={source} style={style}>
      <div class="mermaid-scroll">
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
          {plan.kind === 'flowchart' && <FlowchartDrawing plan={plan} />}
          {plan.kind === 'sequence' && <SequenceDrawing plan={plan} />}
          {plan.kind === 'er' && <ErDrawing plan={plan} />}
        </svg>
      </div>
      <CopyButton text={source} />
    </div>
  )
}
