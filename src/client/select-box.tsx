import type { Child } from 'hono/jsx'
import { StrokeIcon } from './projects/stroke-icon'
import './select-box.css'

export function SelectBox({ hidden, children }: { hidden?: boolean; children: Child }) {
  return (
    <span class="select-box" hidden={hidden}>
      {children}
      <StrokeIcon path="m6 9 6 6 6-6" size={18} />
    </span>
  )
}
