import type { Child } from 'hono/jsx'
import { StrokeIcon } from './projects/stroke-icon'
import './page.css'

export function Page({
  title,
  action,
  busy = false,
  bodyRef,
  name,
  onBack,
  onScroll,
  children,
}: {
  title: string
  action?: Child
  busy?: boolean
  bodyRef?: { current: HTMLDivElement | null }
  name?: string
  onBack: () => void
  onScroll?: () => void
  children: Child
}) {
  return (
    <>
      <header class="page-header">
        <button type="button" class="page-header-button" disabled={busy} onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" size={22} />
        </button>
        <h2>{title}</h2>
        {action}
      </header>
      <div class="page-body" ref={bodyRef} onScroll={onScroll}>
        <div class="page-content" data-page={name}>
          {children}
        </div>
      </div>
    </>
  )
}
