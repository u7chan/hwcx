import { ModeSwitch } from '../mode-switch'
import { CopyButton } from '../projects/copy-button'
import { Spinner } from '../projects/status-icon'
import { isolated, loadRuntime, runtime, runtimeSections, runtimeText } from './runtime-store'
import { SettingsGroup, SettingsLayout } from './settings-layout'

export function RuntimePage() {
  const info = runtime.value
  const sections = info ? runtimeSections(info) : null
  return (
    <SettingsLayout
      page="runtime"
      title="実行環境"
      action={sections && <CopyButton text={runtimeText(sections)} />}
    >
      <ModeSwitch
        value={isolated.value}
        options={[
          [false, 'ホスト'],
          [true, '隔離環境'],
        ]}
        onChange={loadRuntime}
      />
      {info === undefined && (
        <div class="settings-loading" role="status">
          <Spinner />
        </div>
      )}
      {info === null && <small role="alert">実行環境を取得できませんでした</small>}
      {sections?.map(({ title, items }) => (
        <SettingsGroup key={title} title={title}>
          {items.map(({ label, value, missing }) => (
            <div key={label} class="settings-row runtime-item">
              <span>{label}</span>
              <code data-missing={String(!!missing)}>{value}</code>
            </div>
          ))}
        </SettingsGroup>
      ))}
    </SettingsLayout>
  )
}
