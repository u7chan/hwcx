import { providerLabels, type Agent, type Provider } from '../../shared/project'
import type { ProviderUsage } from '../../shared/usage'
import { Dialog, showDialog } from '../dialog'
import { modelInfo } from '../projects/history-store'
import { isClaudeInAgy } from '../projects/models-store'
import { ProviderIcon } from '../projects/provider-icons'
import { StrokeIcon, clockIconPath, externalLinkIconPath } from '../projects/stroke-icon'
import { Spinner } from '../projects/status-icon'
import { appSettings } from '../settings/app-settings-store'
import { now } from '../now-store'
import {
  refreshUsage,
  refreshingUsage,
  showResetTime,
  skeletonRowCount,
  toggleResetTime,
  usages,
} from './usage-store'
import { fetchedText, resetTimeText, usageView, type WindowView } from './usage-view'
import './usage.css'

const releaseUrls: Record<Provider, string> = {
  codex: 'https://github.com/openai/codex/releases',
  claude: 'https://github.com/anthropics/claude-code/releases',
  agy: 'https://github.com/google-antigravity/antigravity-cli/releases',
}

const usageDialog: { current: HTMLDialogElement | null } = { current: null }

export function UsageBar({ window }: { window: Pick<WindowView, 'fill' | 'level' | 'stopped'> }) {
  return (
    <span class="usage-bar" data-level={window.level} data-stopped={String(window.stopped)}>
      <span style={{ width: `${window.fill}%` }} />
    </span>
  )
}

export function UsageValue({ window }: { window: Pick<WindowView, 'level' | 'label'> }) {
  return (
    <span class="usage-value" data-level={window.level}>
      {window.label}
    </span>
  )
}

function UsageColumn({ title, window }: { title: string; window: WindowView }) {
  return (
    <div>
      <div class="usage-column-heading">
        {appSettings.value.usageDisplay === 'remaining' ? `${title} 残り` : title}
        <UsageValue window={window} />
      </div>
      <UsageBar window={window} />
      {window.resetsAt ? (
        <button type="button" class="usage-time" onClick={toggleResetTime}>
          <StrokeIcon path={clockIconPath} size={14} />
          <span aria-hidden={String(showResetTime.value)}>{window.note}</span>
          <span aria-hidden={String(!showResetTime.value)}>
            {resetTimeText(window.resetsAt, now.value)}
          </span>
        </button>
      ) : (
        <span class="usage-note">{window.note}</span>
      )}
    </div>
  )
}

function UsageSkeleton() {
  return Array.from({ length: skeletonRowCount }, (_, row) => (
    <span key={row} class="usage-row usage-skeleton">
      <span />
      <span class="usage-window" />
      <span class="usage-bar" />
      <span class="usage-value" />
      <span class="usage-window" />
      <span class="usage-bar" />
      <span class="usage-value" />
    </span>
  ))
}

function claudeInAgyUsage(usage: ProviderUsage) {
  if (!appSettings.value.offersClaudeInAgy || !usage.claudeInAgy) return null
  return { ...usage, ...usage.claudeInAgy }
}

function ClaudeInAgyRow({ usage }: { usage: ProviderUsage }) {
  const display = appSettings.value.usageDisplay
  const claude = claudeInAgyUsage(usage)
  if (display === 'hidden' || !claude) return null
  const { fiveHour, week, outdated } = usageView(claude, now.value, display)
  return (
    <div class="usage-row usage-claude-in-agy" data-outdated={String(outdated)}>
      <span>Claude</span>
      <span class="usage-window">5時間</span>
      <UsageBar window={fiveHour} />
      <UsageValue window={fiveHour} />
      <span class="usage-window">週</span>
      <UsageBar window={week} />
      <UsageValue window={week} />
    </div>
  )
}

export function UsageDialog() {
  const display = appSettings.value.usageDisplay
  const rows =
    display === 'hidden'
      ? []
      : usages.value.map((usage) => ({
          ...usage,
          ...usageView(usage, now.value, display),
          usage,
        }))
  const fetchedAt = usages.value.flatMap((usage) => usage.fetchedAt ?? [])

  return (
    <Dialog dialogRef={usageDialog} title="利用枠" closesOnOutsideTap>
      {rows.map(({ provider, version, updateVersion, failed, fiveHour, week, outdated, usage }) => (
        <div key={provider} class="usage-detail">
          <div class="usage-provider">
            <ProviderIcon id={provider} />
            {providerLabels[provider]}
            {version && (
              <a
                class="usage-version"
                data-update={String(updateVersion !== null)}
                href={releaseUrls[provider]}
                target="_blank"
                rel="noreferrer"
              >
                <span>{updateVersion ? `v${version} → v${updateVersion}` : `v${version}`}</span>
                <StrokeIcon path={externalLinkIconPath} size={14} />
              </a>
            )}
          </div>
          {failed && <small role="alert">取得に失敗</small>}
          <div class="usage-columns" data-outdated={String(outdated)}>
            <UsageColumn title="5時間" window={fiveHour} />
            <UsageColumn title="週" window={week} />
          </div>
          <ClaudeInAgyRow usage={usage} />
        </div>
      ))}
      <div class="usage-fetched">
        {fetchedText(fetchedAt, now.value)}
        <button
          type="button"
          class="primary"
          disabled={refreshingUsage.value}
          onClick={() => void refreshUsage(true)}
        >
          {refreshingUsage.value && <Spinner />}
          <span>更新</span>
        </button>
      </div>
    </Dialog>
  )
}

export function Usage() {
  const display = appSettings.value.usageDisplay
  if (display === 'hidden') return null
  const rows = usages.value.map((usage) => ({
    ...usage,
    ...usageView(usage, now.value, display),
  }))

  return (
    <div class="usage">
      <button
        type="button"
        class="usage-summary"
        disabled={!rows.length}
        onClick={() => showDialog(usageDialog.current)}
      >
        {!rows.length && refreshingUsage.value && <UsageSkeleton />}
        {rows.map(({ provider, updateVersion, fiveHour, week, outdated }) => (
          <span key={provider} class="usage-row" data-outdated={String(outdated)}>
            <span class="usage-icon" data-update={String(updateVersion !== null)}>
              <ProviderIcon id={provider} />
            </span>
            <span class="usage-window">5h</span>
            <UsageBar window={fiveHour} />
            <UsageValue window={fiveHour} />
            <span class="usage-window">7d</span>
            <UsageBar window={week} />
            <UsageValue window={week} />
          </span>
        ))}
      </button>
    </div>
  )
}

export function ComposerUsage({ agent }: { agent: Agent }) {
  const display = appSettings.value.usageDisplay
  if (display === 'hidden') return null
  const providerUsage = usages.value.find((item) => item.provider === agent.provider)
  const usesClaudeInAgy = isClaudeInAgy(agent.provider, modelInfo.value?.id ?? agent.model)
  const usage = providerUsage && usesClaudeInAgy ? claudeInAgyUsage(providerUsage) : providerUsage
  if (!usage) return null
  const { fiveHour, week, outdated } = usageView(usage, now.value, display)

  return (
    <button
      type="button"
      class="composer-usage"
      data-outdated={String(outdated)}
      onClick={() => showDialog(usageDialog.current)}
    >
      <span class="composer-usage-grid">
        <span class="usage-reset">{fiveHour.reset ?? '5h'}</span>
        <UsageBar window={fiveHour} />
        <UsageValue window={fiveHour} />
        <span class="usage-reset">{week.reset ?? '7d'}</span>
        <UsageBar window={week} />
        <UsageValue window={week} />
      </span>
    </button>
  )
}
