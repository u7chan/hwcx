import type { Child } from 'hono/jsx'
import { pressButtonRow, preventTouchDefaultWhileDragging } from '../projects/drag-sort'
import { StrokeIcon } from '../projects/stroke-icon'

export function SortableRow({
  id,
  enabled = true,
  reorder,
  onOpen,
  children,
}: {
  id: string
  enabled?: boolean
  reorder: (ids: string[]) => Promise<void>
  onOpen: () => void
  children: Child
}) {
  return (
    <li data-drag-id={id}>
      <button
        type="button"
        class="settings-row"
        data-disabled={String(!enabled)}
        onClick={onOpen}
        onPointerDown={(event: PointerEvent) => pressButtonRow(event, reorder)}
        onTouchMove={preventTouchDefaultWhileDragging}
        onTouchEnd={preventTouchDefaultWhileDragging}
        onContextMenu={(event: Event) => event.preventDefault()}
      >
        {children}
        <StrokeIcon path="m9 18 6-6-6-6" size={16} />
      </button>
    </li>
  )
}
