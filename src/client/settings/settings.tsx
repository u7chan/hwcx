import { useRef } from 'hono/jsx'
import { Dialog } from '../dialog'
import { CoreStatus } from '../core/core-status'
import { logout } from '../auth/auth-store'
import { StrokeIcon } from '../projects/stroke-icon'
import { setShowToolCalls, showToolCalls } from './display-store'
import { setTheme, theme, themes } from './theme-store'

const gearIconPath =
  'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'

export function Settings() {
  const dialog = useRef<HTMLDialogElement>(null)

  return (
    <>
      <button type="button" class="project-action" onClick={() => dialog.current?.showModal()}>
        <StrokeIcon path={gearIconPath} size={22} />
      </button>
      <Dialog dialogRef={dialog} title="設定">
        <div class="settings-group">
          <span>テーマ</span>
          <div class="theme-options" role="group">
            {themes.map(([value, label]) => (
              <button
                type="button"
                key={value}
                aria-pressed={theme.value === value ? 'true' : 'false'}
                onClick={() => setTheme(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div class="settings-group">
          <span>ツールコールを表示</span>
          <div class="project-modes mode-switch" role="group">
            {[true, false].map((show) => (
              <button
                type="button"
                key={String(show)}
                aria-pressed={showToolCalls.value === show ? 'true' : 'false'}
                onClick={() => setShowToolCalls(show)}
              >
                {show ? 'ON' : 'OFF'}
              </button>
            ))}
          </div>
        </div>
        <button type="button" class="logout" onClick={logout}>
          ログアウト
        </button>
        <CoreStatus />
      </Dialog>
    </>
  )
}
