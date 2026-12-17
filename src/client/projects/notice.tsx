import type { Child } from 'hono/jsx'
import { StrokeIcon, fileIconPath } from './stroke-icon'
import './notice.css'

const noticeIconPaths = {
  failed: 'M12 3.5 2.5 20h19Z M12 10v4.5 M12 17.2v.1',
  unreadable: `${fileIconPath} M9.5 12l5 5m0-5-5 5`,
  unchanged: `${fileIconPath} M9 14.5l2 2 4-4`,
  notFound: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4-4 M8.8 8.8l4.4 4.4m0-4.4-4.4 4.4',
  withheld:
    'M8 11V7a4 4 0 0 1 8 0v4 M6 11h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z',
  empty: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
}

export function Notice({
  icon,
  text,
  children,
}: {
  icon: keyof typeof noticeIconPaths
  text: string
  children?: Child
}) {
  return (
    <div class="notice" role="status">
      <StrokeIcon path={noticeIconPaths[icon]} size={36} strokeWidth={1.5} />
      <span>{text}</span>
      {children}
    </div>
  )
}
