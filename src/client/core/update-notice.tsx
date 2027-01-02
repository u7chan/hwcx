import { useEffect, useRef } from 'hono/jsx'
import { StrokeIcon } from '../projects/stroke-icon'
import { dismissHeldReload, reloadHeld } from './revision-store'
import { reloadAfterConfirmation } from './unsaved-edits'
import './update-notice.css'

export function UpdateNotice() {
  const notice = useRef<HTMLDivElement>(null)
  const held = reloadHeld.value
  useEffect(() => {
    if (held) notice.current?.showPopover()
  }, [held])

  if (!held) return null
  return (
    <div class="update-notice" popover="manual" role="status" ref={notice}>
      <span>更新があります</span>
      <button class="update-reload" onClick={reloadAfterConfirmation}>
        再読み込み
      </button>
      <button class="update-dismiss" onClick={dismissHeldReload}>
        <StrokeIcon path="M6 6l12 12M18 6 6 18" size={18} />
      </button>
    </div>
  )
}
