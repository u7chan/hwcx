import { appSettings, changeAppSettings } from '../settings/app-settings-store'
import type { DiffLine } from './diff'
import { LineCounts } from './line-counts'
import { Spinner } from './status-icon'
import { StrokeIcon } from './stroke-icon'

export function SplitToggle() {
  return (
    <button
      type="button"
      class="split-toggle"
      aria-pressed={appSettings.value.splitDiff ? 'true' : 'false'}
      onClick={() => changeAppSettings({ splitDiff: !appSettings.value.splitDiff })}
    >
      <StrokeIcon path="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 4v16" />
      2列
    </button>
  )
}

export function PreviewLoading() {
  return (
    <p class="preview-notice">
      <Spinner size={24} />
    </p>
  )
}

export function ChangedLineCounts({ lines }: { lines: DiffLine[] }) {
  const count = (kind: DiffLine['kind']) => lines.filter((line) => line.kind === kind).length
  return <LineCounts added={count('added')} removed={count('removed')} />
}
