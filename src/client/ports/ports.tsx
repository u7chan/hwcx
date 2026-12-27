import { useRef, useState } from 'hono/jsx'
import type { PreviewPort } from '../../shared/ports'
import { DialogFrame, showDialog } from '../dialog'
import { BranchIcon, BranchName, currentBranch } from '../projects/branch'
import { InfoHint } from '../projects/info-hint'
import { projectsState } from '../projects/projects-store'
import { ProviderIcon } from '../projects/provider-icons'
import { slideMenu } from '../projects/slide-menu'
import { Spinner } from '../projects/status-icon'
import { agentDisplayName } from '../projects/agent-status-store'
import {
  StrokeIcon,
  clockIconPath,
  externalLinkIconPath,
  infoIconPath,
  refreshIconPath,
} from '../projects/stroke-icon'
import { loadPorts, loadingPorts, portsError, previewPorts, stopPorts } from './ports-store'
import { previewUrl } from './preview-url'
import './ports.css'

export const portsIconPath =
  'M4.9 19.1C1 15.2 1 8.8 4.9 4.9M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5M19.1 4.9C23 8.8 23 15.1 19.1 19M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0'

const stopIconPath = 'M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z'

const unknownIconPath =
  'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01'

const minuteMs = 60_000

function startedAgo(startedAtMs: number) {
  const minutes = Math.floor((Date.now() - startedAtMs) / minuteMs)
  if (minutes < 1) return 'たった今から'
  if (minutes < 60) return `${minutes}分前から`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}時間前から`
  return `${Math.floor(hours / 24)}日前から`
}

function launchedFrom({ projectId, worktreeId, agentId }: PreviewPort) {
  const state = projectsState.value
  if (state.status !== 'ready') return {}
  const project = state.projects.find((item) => item.id === projectId)
  return {
    project,
    tree: project?.worktrees.find((item) => item.id === worktreeId),
    agent: project?.agents.find((item) => item.id === agentId),
  }
}

function PortPlace({ port }: { port: PreviewPort }) {
  const { project, tree, agent } = launchedFrom(port)
  if (!project)
    return (
      <span class="port-place unknown">
        <StrokeIcon path={unknownIconPath} size={14} />
        <span class="port-project">起動元が分かりません</span>
      </span>
    )
  return (
    <span class="port-place">
      {agent && <ProviderIcon id={agent.provider} />}
      <span class="port-project">{project.name}</span>
      {tree && (
        <>
          <BranchIcon worktreeId={tree.id} />
          <BranchName branch={currentBranch(project.id, tree.id, tree.branch)} />
        </>
      )}
      {!agent && <span class="port-ended">終了済み</span>}
    </span>
  )
}

function PortDetails({ port }: { port: PreviewPort }) {
  const { agent } = launchedFrom(port)
  return (
    <dl class="port-details">
      <dt>コマンド</dt>
      <dd>{port.command}</dd>
      <dt>PID</dt>
      <dd>{port.pid}</dd>
      {port.cwd && (
        <>
          <dt>フォルダー</dt>
          <dd>{port.cwd}</dd>
        </>
      )}
      {agent && (
        <>
          <dt>エージェント</dt>
          <dd class="port-agent">{agentDisplayName(agent)}</dd>
        </>
      )}
    </dl>
  )
}

function PortRow({
  port,
  urls,
  onStop,
}: {
  port: PreviewPort
  urls: string[]
  onStop: () => void
}) {
  return (
    <li class="port-row">
      <span class="port-main">
        <span class="port-line">
          <span class="port-number">{port.port}</span>
          <span class="port-process">{port.name}</span>
          <InfoHint details={() => <PortDetails port={port} />}>
            {() => <StrokeIcon path={infoIconPath} size={16} />}
          </InfoHint>
        </span>
        <PortPlace port={port} />
        <span class="port-age">
          <StrokeIcon path={clockIconPath} size={14} />
          {startedAgo(port.startedAtMs)}
        </span>
      </span>
      <a class="port-open" href={previewUrl(port.port, urls)} target="_blank" rel="noreferrer">
        <StrokeIcon path={externalLinkIconPath} />
      </a>
      <button type="button" class="port-stop" onClick={onStop}>
        <StrokeIcon path={stopIconPath} />
      </button>
    </li>
  )
}

function StopConfirmation({ ports, onBack }: { ports: PreviewPort[]; onBack: () => void }) {
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState('')
  return (
    <form
      method="dialog"
      class="dialog-subpage ports-confirm"
      onSubmit={async (event: Event) => {
        event.preventDefault()
        setStopping(true)
        const failure = await stopPorts(ports)
        setStopping(false)
        if (failure) setError(failure)
        else onBack()
      }}
    >
      <strong class="ports-header">
        <button type="button" class="dialog-back" disabled={stopping} onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          ポート
        </button>
      </strong>
      <div class="dialog-body ports-confirm-body">
        <div class="ports-confirm-head">
          <p class="ports-question">
            {ports.length === 1
              ? `ポート ${ports[0]!.port} を止めますか？`
              : `${ports.length}件をすべて止めますか？`}
          </p>
          <p class="ports-note">子プロセスも一緒に終了し、数秒たっても残っていれば強制終了します</p>
          {error && <p role="alert">{error}</p>}
        </div>
        <ul class="port-rows ports-targets">
          {ports.map((port) => (
            <li key={`${port.port}/${port.pid}`} class="port-row">
              <span class="port-main">
                <span class="port-line">
                  <span class="port-number">{port.port}</span>
                  <span class="port-process">{port.name}</span>
                </span>
                <PortPlace port={port} />
              </span>
            </li>
          ))}
        </ul>
      </div>
      <footer>
        <button type="button" disabled={stopping} onClick={onBack}>
          キャンセル
        </button>
        <button class="danger" disabled={stopping}>
          {stopping && <Spinner />}
          止める
        </button>
      </footer>
    </form>
  )
}

export function Ports() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [confirming, setConfirming] = useState<PreviewPort[] | null>(null)
  const data = previewPorts.value
  if (!data?.range) return null
  const { first, last } = data.range
  const count = data.ports.length
  const confirm = (ports: PreviewPort[]) =>
    slideMenu(dialog.current!, 'submenu', () => setConfirming(ports))
  return (
    <span class="dialog-group">
      {count > 0 ? (
        <button
          type="button"
          class="project-action ports-button"
          onClick={() => {
            setConfirming(null)
            void loadPorts()
            showDialog(dialog.current)
          }}
        >
          <StrokeIcon path={portsIconPath} size={22} />
          <span class="ports-badge">{count}</span>
        </button>
      ) : (
        <span class="project-action ports-idle">
          <InfoHint
            onOpen={() => void loadPorts()}
            details={() => <span>{portsError.value || '起動中のポートはありません'}</span>}
          >
            {() => <StrokeIcon path={portsIconPath} size={22} />}
          </InfoHint>
        </span>
      )}
      <DialogFrame dialogRef={dialog} className="ports-dialog" closesOnOutsideTap={!confirming}>
        <form method="dialog" data-covered={String(!!confirming)}>
          <strong class="ports-header">
            <span>ポート</span>
            <span class="ports-range">{first === last ? first : `${first}–${last}`}</span>
            <button
              type="button"
              class="ports-refresh"
              disabled={loadingPorts.value}
              onClick={() => void loadPorts()}
            >
              {loadingPorts.value ? (
                <Spinner size={18} />
              ) : (
                <StrokeIcon path={refreshIconPath} size={18} />
              )}
            </button>
          </strong>
          <div class="dialog-body ports-body">
            {portsError.value && <p role="alert">{portsError.value}</p>}
            {count ? (
              <ul class="port-rows">
                {data.ports.map((port) => (
                  <PortRow
                    key={`${port.port}/${port.pid}`}
                    port={port}
                    urls={data.urls}
                    onStop={() => confirm([port])}
                  />
                ))}
              </ul>
            ) : (
              <p class="ports-empty">
                <StrokeIcon path={portsIconPath} size={36} strokeWidth={1.6} />
                プレビュー用のポートで動いているものはありません
              </p>
            )}
          </div>
          <footer>
            {count > 1 && (
              <button type="button" class="ports-stop-all" onClick={() => confirm(data.ports)}>
                <StrokeIcon path={stopIconPath} size={18} />
                すべて止める
              </button>
            )}
            <button>閉じる</button>
          </footer>
        </form>
        {confirming && (
          <StopConfirmation
            ports={confirming}
            onBack={() => slideMenu(dialog.current!, 'parent', () => setConfirming(null))}
          />
        )}
      </DialogFrame>
    </span>
  )
}
