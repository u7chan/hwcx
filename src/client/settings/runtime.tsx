import { pageRevision } from '../core/revision-store'
import { CopyButton } from '../projects/copy-button'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon } from '../projects/stroke-icon'
import { runtime, runtimeSections, runtimeText } from './runtime-store'

const runtimeIconPath =
  'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3H4ZM4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9M8 14h.01M12 14h4'

export function RuntimeRow({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" class="settings-link" onClick={onOpen}>
      <span class="settings-label">
        <StrokeIcon path={runtimeIconPath} size={18} />
        <span>実行環境</span>
      </span>
      <span class="settings-link-note">HWCX {pageRevision}</span>
      <StrokeIcon path="m9 18 6-6-6-6" size={16} />
    </button>
  )
}

export function RuntimeSubpage({ onBack }: { onBack: () => void }) {
  const info = runtime.value
  const sections = info ? runtimeSections(info) : null
  return (
    <form method="dialog" class="dialog-subpage runtime-subpage">
      <strong class="copyable-header">
        <button type="button" class="dialog-back" onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          実行環境
        </button>
        {sections && <CopyButton text={runtimeText(sections)} />}
      </strong>
      <div class="dialog-body">
        {info === undefined && (
          <div class="runtime-loading" role="status">
            <Spinner />
          </div>
        )}
        {info === null && <small role="alert">実行環境を取得できませんでした</small>}
        {sections?.map(({ title, items }) => (
          <section key={title} class="runtime-section">
            <h3>{title}</h3>
            <dl>
              {items.map(({ label, value, missing }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd data-missing={missing ? 'true' : undefined}>{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </form>
  )
}
