import { copyAgentId } from './messaging-store'
import { showDialog } from '../dialog'
import { Spinner } from './status-icon'
import { useRef, useState } from 'hono/jsx'
import { OptionsMenu } from './options-menu'
import { slideAgent } from './slide-items'
import { slideMenu } from './slide-menu'
import { StrokeIcon } from './stroke-icon'
import {
  closeAgent,
  moveAgent,
  renameAgent,
  restartAgent,
  restartingAgentIds,
  startingAgentIds,
} from './projects-store'
import type { MoveDestination } from './projects-store'

async function dissolveAgent(id: string) {
  const row = document.querySelector<HTMLElement>(`.agents > li[data-drag-id="${CSS.escape(id)}"]`)
  if (!row || !matchMedia('(prefers-reduced-motion: no-preference)').matches) return
  const onlyRow = row.parentElement?.children.length === 1
  const target = (onlyRow && row.closest<HTMLElement>('.agent-group, .active-band')) || row
  target.inert = true
  target.style.setProperty('--dissolve-height', `${target.offsetHeight}px`)
  target.classList.add('dissolving')
  const animation = target
    .getAnimations()
    .find((item) => item instanceof CSSAnimation && item.animationName === 'agent-collapse')
  await animation?.finished.catch(() => {})
}

const moves: { destination: MoveDestination; label: string; icon: string }[] = [
  { destination: 'top', label: '一番上', icon: 'M5 4h14M12 20V9m-5 5 5-5 5 5' },
  { destination: 'up', label: '1つ上', icon: 'M12 19V5m-6 6 6-6 6 6' },
  { destination: 'down', label: '1つ下', icon: 'M12 5v14m-6-6 6 6 6-6' },
  { destination: 'bottom', label: '一番下', icon: 'M5 20h14M12 4v11m-5-5 5 5 5-5' },
]

export function AgentMenu({
  projectId,
  agentId,
  worktreeId,
  name,
  busy,
  restartable,
  first = true,
  last = true,
}: {
  projectId: string
  agentId: string
  worktreeId: string
  name: string
  busy: boolean
  restartable: boolean
  first?: boolean
  last?: boolean
}) {
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [choosingMove, setChoosingMove] = useState(false)
  const linked = worktreeId !== 'main'
  const movable = !first || !last
  const [warning, setWarning] = useState('')
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const rename = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLDialogElement>(null)

  function open(dialog: HTMLDialogElement | null) {
    menu.current?.hidePopover()
    setWarning('')
    setError('')
    if (input.current) input.current.value = name
    showDialog(dialog)
  }

  return (
    <span class="dialog-group">
      <OptionsMenu
        triggerClass="agent-options"
        menuHeight={movable && linked ? 288 : movable || linked ? 244 : 200}
        menuRef={menu}
        onOpen={() => setChoosingMove(false)}
      >
        {choosingMove ? (
          <>
            <button
              type="button"
              onClick={() => slideMenu(menu.current!, 'parent', () => setChoosingMove(false))}
            >
              <StrokeIcon path="m15 18-6-6 6-6" />
              移動
            </button>
            {moves.map(({ destination, label, icon }) => (
              <button
                key={destination}
                type="button"
                disabled={destination === 'top' || destination === 'up' ? first : last}
                onClick={() => {
                  menu.current!.hidePopover()
                  slideAgent(
                    menu.current!.closest('li')!,
                    () => void moveAgent(projectId, agentId, destination),
                  )
                }}
              >
                <StrokeIcon path={icon} />
                {label}
              </button>
            ))}
          </>
        ) : (
          <>
            <button type="button" onClick={() => open(rename.current)}>
              <StrokeIcon path="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
              名前を変更
            </button>
            <button
              type="button"
              onClick={async (event) => {
                await copyAgentId(agentId, event.currentTarget as HTMLButtonElement)
                menu.current?.hidePopover()
              }}
            >
              <StrokeIcon path="M15 5V4Q15 3 14 3H4Q3 3 3 4V14Q3 15 4 15H5M8 10Q8 8 10 8H19Q21 8 21 10V19Q21 21 19 21H10Q8 21 8 19Z" />
              エージェント ID をコピー
            </button>
            {movable && (
              <button
                type="button"
                onClick={() => slideMenu(menu.current!, 'submenu', () => setChoosingMove(true))}
              >
                <StrokeIcon path="M7 20V4M3 8l4-4 4 4M17 4v16m-4-4 4 4 4-4" />
                移動
                <span class="submenu-mark">
                  <StrokeIcon path="m9 18 6-6-6-6" size={16} />
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={
                !restartable ||
                restartingAgentIds.value.has(agentId) ||
                startingAgentIds.value.has(agentId)
              }
              onClick={() => {
                menu.current?.hidePopover()
                void restartAgent(agentId)
              }}
            >
              <StrokeIcon path="M21 12a9 9 0 1 1-9-9c2.5 0 4.9 1 6.7 2.7L21 8M21 3v5h-5" />
              再起動
            </button>
            <button
              type="button"
              class="danger"
              onClick={() => {
                setDeleting(false)
                open(close.current)
              }}
            >
              <StrokeIcon path="M12 2v10M18.36 6.64a9 9 0 1 1-12.73 0" />
              エージェントを終了
            </button>
            {linked && (
              <button
                type="button"
                class="danger"
                onClick={() => {
                  setDeleting(true)
                  open(close.current)
                }}
              >
                <StrokeIcon path="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" />
                ワークツリーを削除
              </button>
            )}
          </>
        )}
      </OptionsMenu>
      <dialog class="agent-dialog" ref={rename}>
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (!input.current || saving) return
            const value = input.current.value.trim()
            if (!value) return setError('名前を入力してください')
            setSaving(true)
            const message = await renameAgent(projectId, agentId, value)
            setSaving(false)
            setError(message)
            if (!message) rename.current?.close()
          }}
        >
          <strong>エージェント名を変更</strong>
          <div class="dialog-body">
            <input ref={input} maxLength={64} required disabled={saving} />
          </div>
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => rename.current?.close()}>
              キャンセル
            </button>
            <button disabled={saving}>{saving && <Spinner />}保存</button>
          </footer>
        </form>
      </dialog>
      <dialog
        class="agent-dialog"
        ref={close}
        onCancel={(event: Event) => {
          if (saving) event.preventDefault()
        }}
      >
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (saving) return
            setSaving(true)
            const result = await closeAgent(
              projectId,
              agentId,
              () => {
                close.current?.close()
                return dissolveAgent(agentId)
              },
              warning || (busy ? 'working' : ''),
              deleting ? worktreeId : undefined,
            )
            setSaving(false)
            setWarning(result.warning ?? '')
            setError(result.error)
          }}
        >
          <strong>{deleting ? 'ワークツリーを削除' : 'エージェントを終了'}</strong>
          <div class="dialog-body">
            {deleting ? (
              <>
                <span>「{name}」を終了して、次のワークツリーを削除しますか？</span>
                <code>{worktreeId}</code>
                <small>
                  ブランチと会話履歴は残ります。Git
                  の管理対象から除外したファイルもフォルダーごと削除されます
                </small>
              </>
            ) : (
              <>
                <span>「{name}」を終了しますか？</span>
                <small>端末を終了し、一覧から削除します。会話履歴は残ります</small>
              </>
            )}
            {warning === 'blocked' ? (
              <span role="alert">入力待ちです。回答せずに終了しますか？</span>
            ) : (
              (busy || warning === 'working') && (
                <span role="alert">実行中の作業が中断されます</span>
              )
            )}
          </div>
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => close.current?.close()}>
              キャンセル
            </button>
            <button class="danger" disabled={saving}>
              {saving && <Spinner />}
              {deleting ? '削除' : '終了'}
            </button>
          </footer>
        </form>
      </dialog>
    </span>
  )
}
