import { computed } from 'hono/jsx/signal'
import { permissionLabels, providerLabels, type Agent } from '../../shared/project'
import { now } from '../now-store'
import { openAgentSettings } from './agent-settings-store'
import { agentStatuses } from './agent-status-store'
import { CachePie, cacheRemaining } from './cache-pie'
import { formatClock, formatScheduledDay } from './clock'
import { CopyButton } from './copy-button'
import { EffortBadge } from './effort-badge'
import { cacheExpiresAt, conversationIdle, modelInfo, scheduledMessage } from './history-store'
import { InfoHint } from './info-hint'
import { claudeAliasName, startupModelName } from './models-store'
import { ProviderIcon } from './provider-icons'
import { pullRequest } from './pull-request-store'
import { scheduleDueAtMs, schedulingOn } from './scheduled-store'
import {
  StrokeIcon,
  clockIconPath,
  mergedPullRequestIconPath,
  pullRequestIconPath,
  remoteIconPath,
  settingsIconPath,
  skillsOffIconPath,
  systemPromptOutdatedIconPath,
  unlockIconPath,
} from './stroke-icon'

function CacheTimer() {
  const expiresAt = cacheExpiresAt.value
  if (expiresAt === null) return null
  const { remainingMinutes, remainingPercent, tone } = cacheRemaining(expiresAt, now.value)
  const deadline = new Date(expiresAt).toLocaleTimeString('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
  })
  return (
    <span class="cache-timer" data-tone={tone}>
      <InfoHint
        details={() => (
          <>
            {tone === 'expired' ? (
              <div class="cache-headline">キャッシュは切れています</div>
            ) : (
              <>
                <div class="cache-headline">
                  キャッシュの残り <strong>{remainingMinutes}分</strong>
                </div>
                <progress value={remainingPercent} max={100} />
              </>
            )}
            <div class="cache-deadline">
              <span>期限</span>
              <span>{deadline}</span>
            </div>
            <p>
              {tone === 'expired'
                ? '次の送信でキャッシュを作り直します'
                : '期限内に送ると読み込みが安くなり、期限が 1 時間延びます。モデルやエフォートの変更、圧縮で切れます'}
            </p>
          </>
        )}
      >
        {() => (
          <>
            <CachePie remainingPercent={remainingPercent} size={14} />
            {tone === 'expired' ? '切れ' : remainingMinutes + 'm'}
          </>
        )}
      </InfoHint>
    </span>
  )
}

function PullRequestLink() {
  const shown = pullRequest.value
  if (!shown) return null
  const merged = shown.mergedAtMs !== null
  return (
    <a
      class="pull-request"
      data-merged={String(merged)}
      href={shown.url}
      target="_blank"
      rel="noreferrer"
    >
      <span>
        <StrokeIcon
          size={14}
          strokeWidth={2.2}
          path={merged ? mergedPullRequestIconPath : pullRequestIconPath}
        />
        #{shown.number}
      </span>
    </a>
  )
}

function ScheduleIndicator() {
  const scheduled = scheduledMessage.value
  const dueAtMs = scheduled?.dueAtMs ?? (schedulingOn.value ? scheduleDueAtMs.value : null)
  if (dueAtMs === null) return null
  const when = `${formatScheduledDay(dueAtMs, now.value)} ${formatClock(dueAtMs)}`
  return (
    <span class="schedule-indicator" data-failed={String(!!scheduled?.failure)}>
      <InfoHint
        details={() => (
          <span>
            {scheduled?.failure
              ? scheduled.failure
              : scheduled
                ? `${when} に送信します`
                : `送信すると ${when} に予約します`}
          </span>
        )}
      >
        {() => (
          <>
            <StrokeIcon size={16} path={clockIconPath} />
            <span class="schedule-clock">{formatClock(dueAtMs)}</span>
          </>
        )}
      </InfoHint>
    </span>
  )
}

function modelMetaLines(provider: Agent['provider'], info: { id: string; effort?: string }) {
  const fields = [
    `provider = ${provider === 'agy' ? 'antigravity' : provider}`,
    `model = ${info.id}`,
  ]
  if (info.effort) fields.push(`effort = ${info.effort}`)
  return fields.join('\n')
}

function ModelDetails({
  agent,
  info,
  close,
}: {
  agent: Agent
  info: { id: string; effort?: string }
  close: () => void
}) {
  const remoteMcpNames = agent.remoteMcpServers?.map(({ name }) => name) ?? []
  return (
    <>
      <dl>
        <dt>モデル</dt>
        <dd>
          <code>{info.id}</code>
          <CopyButton text={info.id} />
        </dd>
        {info.effort && (
          <>
            <dt>エフォート</dt>
            <dd>{info.effort}</dd>
          </>
        )}
        {!agent.isolation && (
          <>
            <dt>動的 MCP</dt>
            <dd>{remoteMcpNames.join('\n') || 'なし'}</dd>
          </>
        )}
      </dl>
      <div class="model-actions">
        <CopyButton text={modelMetaLines(agent.provider, info)} label="モデル情報をコピー" />
        {!agent.isolation && (
          <button
            type="button"
            disabled={!conversationIdle.value}
            onClick={() => {
              close()
              void openAgentSettings(agent)
            }}
          >
            <StrokeIcon size={16} path={settingsIconPath} />
            設定を変更
          </button>
        )}
      </div>
    </>
  )
}

function SystemPromptOutdatedMark({ agent }: { agent: Agent }) {
  const outdated = computed(() => agentStatuses.value[agent.id]?.systemPromptOutdated).value
  if (!outdated) return null
  return (
    <span class="system-prompt-outdated">
      <InfoHint
        details={() => (
          <span>
            システムプロンプトが古いままです。
            {agent.provider === 'agy'
              ? '再起動すると反映されます'
              : (outdated === 'terminal' ? '再起動してから、' : '') +
                '新しい会話を始めるか、圧縮すると反映されます'}
          </span>
        )}
      >
        {() => <StrokeIcon size={16} path={systemPromptOutdatedIconPath} />}
      </InfoHint>
    </span>
  )
}

export function ModelInfo({ agent }: { agent: Agent }) {
  const info = modelInfo.value
  const forcedBypass = agent.provider === 'agy' && agent.permissionMode === 'bypass'
  const mode = forcedBypass ? 'bypass' : (info?.permissionMode ?? agent.permissionMode)
  return (
    <div class="model-info">
      {info ? (
        <span class="model-summary">
          <InfoHint
            key={info.id}
            details={(close) => <ModelDetails agent={agent} info={info} close={close} />}
          >
            {() => (
              <>
                <ProviderIcon id={agent.provider} />
                <span class="model-name">{claudeAliasName(agent, info.id) ?? info.model}</span>
                {info.effort && <EffortBadge effort={info.effort} />}
              </>
            )}
          </InfoHint>
        </span>
      ) : (
        <span>
          <ProviderIcon id={agent.provider} />
          <span class="model-name">
            {startupModelName(agent) ?? agent.model ?? providerLabels[agent.provider]}
          </span>
        </span>
      )}
      <PullRequestLink />
      <CacheTimer />
      <ScheduleIndicator />
      <SystemPromptOutdatedMark agent={agent} />
      {agent.remoteMcpServers && (
        <span class="remote-mcp-selected">
          <InfoHint
            details={() => (
              <span>
                動的 MCP
                {agent.remoteMcpServers!.map(({ name }) => (
                  <span key={name} class="remote-mcp-name">
                    {name}
                  </span>
                ))}
              </span>
            )}
          >
            {() => <StrokeIcon size={16} path={remoteIconPath} />}
          </InfoHint>
        </span>
      )}
      {agent.skillsDisabled && (
        <span class="skills-off">
          <InfoHint
            details={() => (
              <span>
                スキル無効：モデルが自分からはスキルを使いません。TUI で
                {agent.provider === 'codex' ? ' $スキル名 ' : ' /スキル名 '}
                を入力すると使えます
              </span>
            )}
          >
            {() => <StrokeIcon size={16} path={skillsOffIconPath} />}
          </InfoHint>
        </span>
      )}
      {mode && (
        <span class="permission-mode" data-permission-mode={mode}>
          <InfoHint
            details={() => (
              <span>
                {agent.isolation
                  ? '権限の変更は TUI で行います'
                  : '権限は TUI か、モデル名を押して開く「設定を変更」で変えられます'}
              </span>
            )}
          >
            {() => (
              <>
                {mode === 'bypass' && <StrokeIcon size={16} path={unlockIconPath} />}
                {permissionLabels[mode]}
                <StrokeIcon size={14} path="m6 9 6 6 6-6" />
              </>
            )}
          </InfoHint>
        </span>
      )}
    </div>
  )
}
