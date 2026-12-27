import {
  compacting,
  conversationIdle,
  contextUsage,
  historyStatus,
  sendMessage,
} from './history-store'
import { canPostponeCompaction, type Agent } from '../../shared/project'
import { ModeSwitch } from '../mode-switch'
import { compactionLengthsText } from '../settings/app-settings-store'
import { restartWithCompaction } from './projects-store'
import { InfoHint } from './info-hint'
import { shortTokens } from './short-tokens'
import { Spinner } from './status-icon'
import { StrokeIcon, compactionIconPath } from './stroke-icon'

function UnknownContextMeter({ window }: { window?: number }) {
  return (
    <InfoHint
      details={() => (
        <>
          <div>次の応答後に表示されます</div>
          {window && (
            <table>
              <tbody>
                <tr>
                  <th>上限</th>
                  <td>{shortTokens(window)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </>
      )}
    >
      {() => (
        <>
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="none"
            stroke-width="3"
            aria-hidden="true"
          >
            <circle cx="10" cy="10" r="8" style={{ stroke: 'var(--color-meter-track)' }} />
          </svg>
          <span>?</span>
        </>
      )}
    </InfoHint>
  )
}

export function ContextMeter({ agent }: { agent: Agent }) {
  const usage = contextUsage.value
  if (historyStatus.value !== 'ready') return null
  if (!usage || usage.tokens === null) return <UnknownContextMeter window={usage?.window} />
  const { tokens, window, compactAt, compactPercent } = usage
  const percent = Math.round(compactPercent ?? (tokens / window) * 100)
  const percentToCompaction = compactAt ? (tokens / compactAt) * 100 : percent
  const compactLinePercent = compactAt && (compactAt / window) * 100
  const [headline, headlineValue] =
    compactPercent != null
      ? ['自動圧縮のしきい値の', `${percent}%`]
      : compactAt
        ? ['圧縮まで', `約 ${shortTokens(Math.max(0, compactAt - tokens))}`]
        : ['残り', shortTokens(Math.max(0, window - tokens))]
  const color =
    percentToCompaction >= 90
      ? 'var(--color-meter-danger)'
      : percentToCompaction >= 70
        ? 'var(--color-meter-warning)'
        : 'var(--color-meter)'
  return (
    <InfoHint
      details={(close) => (
        <>
          <div class="context-headline">
            {headline} <strong>{headlineValue}</strong>
          </div>
          <div class="context-bar">
            <progress style={{ color }} value={percent} max={100} />
            {compactLinePercent && (
              <div class="compact-line" style={{ left: `${compactLinePercent}%` }} />
            )}
          </div>
          <table>
            <tbody>
              <tr>
                <th>
                  <i class="context-mark" style={{ background: color }} />
                  使用中
                </th>
                <td>{shortTokens(tokens)}</td>
                <td>{compactPercent == null && `${percent}%`}</td>
              </tr>
              {compactAt && compactLinePercent && (
                <tr>
                  <th>
                    <i class="context-mark compact-mark" />
                    自動圧縮
                  </th>
                  <td>約 {shortTokens(compactAt)}</td>
                  <td>{Math.round(compactLinePercent)}%</td>
                </tr>
              )}
              <tr>
                <th>
                  <i class="context-mark" />
                  {compactPercent == null ? '上限' : 'モデル上限'}
                </th>
                <td>{shortTokens(window)}</td>
                <td />
              </tr>
            </tbody>
          </table>
          {canPostponeCompaction(agent.provider) && !agent.isolation && (
            <div class="compaction-timing">
              自動圧縮のタイミング
              <ModeSwitch
                look="view-switch"
                value={!!agent.compactionPostponed}
                options={[
                  [false, '標準'],
                  [true, '長め'],
                ]}
                disabled={!conversationIdle.value}
                onChange={(postponed) => {
                  if (postponed === !!agent.compactionPostponed) return
                  close()
                  void restartWithCompaction(agent.id, postponed)
                }}
              />
              <small>切り替えると再起動して会話を続けます</small>
              <small>次の起動から{compactionLengthsText(agent.provider)}</small>
            </div>
          )}
          <button
            type="button"
            class="compact-context"
            disabled={!conversationIdle.value}
            onClick={() => {
              close()
              void sendMessage('/compact')
            }}
          >
            {compacting.value ? <Spinner /> : <StrokeIcon size={16} path={compactionIconPath} />}
            コンテキストを圧縮
          </button>
        </>
      )}
    >
      {() => (
        <>
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="none"
            stroke-width="3"
            aria-hidden="true"
          >
            <circle cx="10" cy="10" r="8" style={{ stroke: 'var(--color-meter-track)' }} />
            <circle
              cx="10"
              cy="10"
              r="8"
              style={{ stroke: color }}
              pathLength="100"
              stroke-dasharray={Math.min(100, percent) + ' 100'}
              transform="rotate(-90 10 10)"
            />
            {compactLinePercent && (
              <line
                x1="10"
                y1="0"
                x2="10"
                y2="5"
                stroke-width="2"
                style={{ stroke: 'var(--color-text)' }}
                transform={`rotate(${compactLinePercent * 3.6} 10 10)`}
              />
            )}
          </svg>
          <span>{percent}%</span>
        </>
      )}
    </InfoHint>
  )
}
