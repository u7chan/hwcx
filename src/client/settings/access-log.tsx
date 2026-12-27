import type { Child } from 'hono/jsx'
import {
  accessLogDays,
  isAgyTelemetryHost,
  maxToolCalls,
  otherHosts,
  type AccessLogSummary,
  type HostAccess,
  type ToolCallState,
  type ToolCallSummary,
  type ToolOutput,
} from '../../shared/access-log'
import { formatClock } from '../projects/clock'
import { reservedModelName } from '../projects/models-store'
import { ProviderIcon } from '../projects/provider-icons'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon, checkIconPath } from '../projects/stroke-icon'
import {
  accessLogError,
  accessLogs,
  openAccessLog,
  openToolCall,
  openedCall,
  openedLog,
} from './access-log-store'
import { SettingsGroup, SettingsLabel, SettingsLayout } from './settings-layout'
import './access-log.css'

const retentionNote = `隔離エージェントを終了しても残ります。最終利用から${accessLogDays}日たつと自動で消えます`

const callStates: Record<ToolCallState, { label: string; icon?: string }> = {
  running: { label: '実行中' },
  done: { label: '成功', icon: checkIconPath },
  failed: { label: '失敗', icon: 'M12 7v6M12 16.5v.1M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z' },
  refused: { label: '拒否', icon: 'M5.6 5.6l12.8 12.8M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z' },
  unknown: { label: '結果は不明' },
}

const reasonLabels: Partial<Record<ToolCallState, string>> = {
  refused: '拒否した理由',
  unknown: '理由',
}

const outputLabels: Record<ToolOutput['kind'], string> = {
  text: '文章',
  image: '画像',
  audio: '音声',
  file: 'ファイル',
}

function isToday(timeMs: number) {
  return new Date(timeMs).toDateString() === new Date().toDateString()
}

function formatDay(timeMs: number) {
  const date = new Date(timeMs)
  return isToday(timeMs) ? '今日' : `${date.getMonth() + 1}月${date.getDate()}日`
}

function formatTime(timeMs: number) {
  const date = new Date(timeMs)
  const day = isToday(timeMs) ? '' : `${date.getMonth() + 1}/${date.getDate()} `
  return day + formatClock(timeMs)
}

function MessageRow({ children }: { children: Child }) {
  return <div class="settings-row access-log-message">{children}</div>
}

export function UsageSummary({ log: { callCount, hostCount } }: { log: AccessLogSummary }) {
  return (
    <small class="access-log-summary">
      {callCount !== undefined && <span>ツール {callCount} 回</span>}
      <span>接続先 {hostCount} 件</span>
    </small>
  )
}

function NoLogs() {
  return (
    <SettingsGroup>
      <MessageRow>まだ記録がありません</MessageRow>
    </SettingsGroup>
  )
}

function LogRow({ log }: { log: AccessLogSummary }) {
  return (
    <button
      type="button"
      class="settings-row access-log-row"
      onClick={() => openAccessLog(log.agentId)}
    >
      <ProviderIcon id={log.provider} />
      <span class="access-log-main">
        <span>{log.name}</span>
        <UsageSummary log={log} />
      </span>
      <span class="access-log-side">
        <small>{formatClock(log.startedAt)}</small>
        {log.ended && <small>終了済み</small>}
      </span>
      <StrokeIcon path="m9 18 6-6-6-6" size={16} />
    </button>
  )
}

export function AccessLogsPage() {
  const logs = accessLogs.value
  const days = [...new Set(logs?.map(({ startedAt }) => formatDay(startedAt)))]
  return (
    <SettingsLayout page="isolation/log" title="実行履歴">
      {accessLogError.value && <span role="alert">{accessLogError.value}</span>}
      {!logs && !accessLogError.value && <Spinner />}
      {days.map((day) => (
        <SettingsGroup key={day} title={day}>
          {logs!
            .filter(({ startedAt }) => formatDay(startedAt) === day)
            .map((log) => (
              <LogRow key={log.agentId} log={log} />
            ))}
        </SettingsGroup>
      ))}
      {logs?.length === 0 && <NoLogs />}
      <p class="settings-note">{retentionNote}</p>
    </SettingsLayout>
  )
}

function CallState({ state }: { state: ToolCallState }) {
  const { label, icon } = callStates[state]
  return (
    <span class="tool-call-state" data-state={state}>
      {state === 'running' && <Spinner />}
      {icon && <StrokeIcon path={icon} size={16} />}
      {label}
    </span>
  )
}

function Calls({ calls }: { calls: ToolCallSummary[] }) {
  return (
    <SettingsGroup
      title="実行したツール"
      note={
        calls.length >= maxToolCalls
          ? `記録の上限の ${maxToolCalls.toLocaleString()} 回に達したため、以降の実行は拒否します`
          : undefined
      }
    >
      {calls.map(({ id, server, tool, state, startedAt }) => (
        <button
          key={id}
          type="button"
          class="settings-row access-log-row"
          onClick={() => openToolCall(id)}
        >
          <span class="access-log-main">
            <span>{tool}</span>
            <small>{server}</small>
          </span>
          <span class="access-log-side">
            <CallState state={state} />
            <small>{formatTime(startedAt)}</small>
          </span>
          <StrokeIcon path="m9 18 6-6-6-6" size={16} />
        </button>
      ))}
      {!calls.length && <MessageRow>まだ実行していません</MessageRow>}
    </SettingsGroup>
  )
}

function Hosts({ title, note, hosts }: { title: string; note?: string; hosts: HostAccess[] }) {
  return (
    <SettingsGroup title={title} note={note}>
      {hosts.map(({ host, count, lastAt }) => (
        <div key={host} class="settings-row access-log-row">
          <span class="access-log-main">
            <span>{host === otherHosts ? 'そのほか' : host}</span>
            <small>最終: {formatTime(lastAt)}</small>
          </span>
          <span class="access-log-side">{count} 回</span>
        </div>
      ))}
      {!hosts.length && <MessageRow>なし</MessageRow>}
    </SettingsGroup>
  )
}

export function AccessLogPage() {
  const log = openedLog.value
  const refused = log?.hosts.filter(({ allowed }) => !allowed) ?? []
  const telemetry = refused.filter(({ host }) => log && isAgyTelemetryHost(log.provider, host))
  return (
    <SettingsLayout page="isolation/log/detail" title="実行履歴">
      {accessLogError.value && <span role="alert">{accessLogError.value}</span>}
      {log === undefined && !accessLogError.value && <Spinner />}
      {log === null && <NoLogs />}
      {log && (
        <>
          <div class="access-log-agent">
            <ProviderIcon id={log.provider} />
            <div>
              <strong>{log.name}</strong>
              <span>
                {reservedModelName(log.provider, log.model)}
                <span>{log.folder}/</span>
              </span>
            </div>
            {log.ended && <small>終了済み</small>}
          </div>
          {log.calls && <Calls calls={log.calls} />}
          <Hosts
            title="拒否した接続先"
            note="エージェントの通信先に加え、CLI の自動送信（利用状況など）も含まれます"
            hosts={refused.filter((access) => !telemetry.includes(access))}
          />
          {telemetry.length > 0 && (
            <Hosts
              title="CLI の自動送信先（拒否）"
              hosts={telemetry}
              note="Antigravity が利用状況の送信に使う接続先です。同じ宛先へのほかの通信も含みます。"
            />
          )}
          <Hosts title="許可した接続先" hosts={log.hosts.filter(({ allowed }) => allowed)} />
        </>
      )}
    </SettingsLayout>
  )
}

function formatSize(bytes: number) {
  if (bytes < 1000) return `${bytes} B`
  const kilobytes = bytes / 1000
  return kilobytes < 1000 ? `${Math.round(kilobytes)} KB` : `${(kilobytes / 1000).toFixed(1)} MB`
}

function OutputDetail({ output: { kind, mimeType, size } }: { output: ToolOutput }) {
  return (
    <span class="access-log-summary">
      {mimeType && <span>{mimeType}</span>}
      <span>{kind === 'text' ? `${size.toLocaleString()} 文字` : formatSize(size)}</span>
    </span>
  )
}

function TextRow({ label, children }: { label: string; children: Child }) {
  return (
    <div class="settings-row tool-call-text">
      <span>{label}</span>
      <p>{children}</p>
    </div>
  )
}

function ValueRow({ label, children }: { label: string; children: Child }) {
  return (
    <div class="settings-row">
      <SettingsLabel>{label}</SettingsLabel>
      <span class="settings-row-note">{children}</span>
    </div>
  )
}

export function ToolCallPage() {
  const call = openedCall.value
  return (
    <SettingsLayout page="isolation/log/detail/call" title={call?.tool ?? ''}>
      {accessLogError.value && <span role="alert">{accessLogError.value}</span>}
      {!call && !accessLogError.value && <Spinner />}
      {call && (
        <>
          <SettingsGroup>
            <ValueRow label="状態">
              <CallState state={call.state} />
            </ValueRow>
            <ValueRow label="MCP">{call.server}</ValueRow>
            <ValueRow label="実行時刻">{formatTime(call.startedAt)}</ValueRow>
            {call.endedAt !== undefined && call.state !== 'refused' && (
              <ValueRow label="所要時間">
                {Math.max(1, Math.round((call.endedAt - call.startedAt) / 1000))} 秒
              </ValueRow>
            )}
          </SettingsGroup>
          <SettingsGroup
            title="入力"
            note={
              call.omittedInput
                ? `長いため、残り ${call.omittedInput.toLocaleString()} 文字は記録していません`
                : undefined
            }
          >
            {call.input.map(({ name, value }) => (
              <TextRow key={name} label={name}>
                {value}
              </TextRow>
            ))}
            {!call.input.length && <MessageRow>なし</MessageRow>}
          </SettingsGroup>
          {(call.reason || !!call.output.length) && (
            <SettingsGroup
              title="結果"
              note={call.output.length ? '画像、音声、文章の中身は記録しません' : undefined}
            >
              {call.reason && (
                <TextRow label={reasonLabels[call.state] ?? 'エラー'}>{call.reason}</TextRow>
              )}
              {call.output.map((output, index) => (
                <ValueRow key={index} label={outputLabels[output.kind]}>
                  <OutputDetail output={output} />
                </ValueRow>
              ))}
            </SettingsGroup>
          )}
        </>
      )}
    </SettingsLayout>
  )
}
