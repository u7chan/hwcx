import type { Child } from 'hono/jsx'
import {
  accessLogDays,
  otherHosts,
  type AccessLogSummary,
  type HostAccess,
} from '../../shared/access-log'
import { formatClock } from '../projects/clock'
import { reservedModelName } from '../projects/models-store'
import { ProviderIcon } from '../projects/provider-icons'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon } from '../projects/stroke-icon'
import { accessLogError, accessLogs, openAccessLog, openedLog } from './access-log-store'
import { SettingsGroup, SettingsLayout } from './settings-layout'
import './access-log.css'

const retentionNote = `隔離エージェントを終了しても残ります。最後の接続から${accessLogDays}日たつと自動で消えます`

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
        <small>接続先 {log.hostCount} 件</small>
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
    <SettingsLayout page="isolation/log" title="利用の記録">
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

function Hosts({ title, note, hosts }: { title: string; note?: string; hosts: HostAccess[] }) {
  return (
    <SettingsGroup title={title} note={note}>
      {hosts.map(({ host, count, lastAt }) => (
        <div key={host} class="settings-row access-log-row">
          <span class="access-log-main">
            <span>{host === otherHosts ? 'そのほか' : host}</span>
            <small>最後は {formatTime(lastAt)}</small>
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
  return (
    <SettingsLayout page="isolation/log/detail" title="利用の記録">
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
          <Hosts
            title="断った接続先"
            note="エージェントが開こうとした先のほか、CLI が自動で送る利用状況なども含みます"
            hosts={log.hosts.filter(({ allowed }) => !allowed)}
          />
          <Hosts title="許可した接続先" hosts={log.hosts.filter(({ allowed }) => allowed)} />
        </>
      )}
    </SettingsLayout>
  )
}
