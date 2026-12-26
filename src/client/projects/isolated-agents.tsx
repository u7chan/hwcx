import { agentHash, type Agent } from '../../shared/project'
import { UsageSummary } from '../settings/access-log'
import { conversationLog, openAccessLog } from '../settings/access-log-store'
import { agentStatuses } from './agent-status-store'
import { canRequestPreview, previewRequestedIds, requestPreview } from './isolated-agents-store'
import { reservedModelName } from './models-store'
import { navigate } from './navigation-store'
import { getSelectedAgent, isolatedAgentsOf } from './projects-store'
import { ProviderIcon } from './provider-icons'
import { AttentionIcon, Spinner } from './status-icon'
import { StrokeIcon, boxIconPath, checkIconPath, listIconPath } from './stroke-icon'
import { VisibleScope } from './visible-scope'
import './isolated-agents.css'

type Progress = 'starting' | 'waiting' | 'working' | 'attention' | 'stopped' | 'done'

const progressLabels: Record<Progress, string> = {
  starting: '起動中',
  waiting: '依頼待ち',
  working: '制作中',
  attention: '確認が必要',
  stopped: '未起動',
  done: '完成',
}

function progressOf({ id, isolation }: Agent): Progress {
  const status = agentStatuses.value[id]
  if (!status?.state || status.state === 'starting') return 'starting'
  if (status.state === 'working') return 'working'
  if (status.state === 'blocked' || status.state === 'confirm') return 'attention'
  if (status.state === 'stopped') return 'stopped'
  if (status.prompted) return 'done'
  return isolation?.unsentTask ? 'starting' : 'waiting'
}

function ProgressLabel({ progress }: { progress: Progress }) {
  return (
    <span class="isolated-progress" data-progress={progress}>
      {(progress === 'working' || progress === 'starting') && <Spinner />}
      {progress === 'attention' && <AttentionIcon />}
      {progress === 'done' && <StrokeIcon path={checkIconPath} size={16} strokeWidth={2.4} />}
      {progressLabels[progress]}
    </span>
  )
}

function IsolatedAgentCard({ agent, projectId }: { agent: Agent; projectId: string }) {
  const progress = progressOf(agent)
  return (
    <article class="isolated-agent" data-progress={progress}>
      <header>
        <ProviderIcon id={agent.provider} />
        <strong>{agent.name}</strong>
        <span>{reservedModelName(agent.provider, agent.model)}</span>
        <ProgressLabel progress={progress} />
      </header>
      <p>
        <StrokeIcon path={boxIconPath} size={16} />
        <span>
          {agent.isolation!.agentCreatesFolder ? '新規フォルダー' : agent.isolation!.folder + '/'}
        </span>
      </p>
      <footer>
        {progress === 'done' && !agent.isolation?.agentCreatesFolder && (
          <button
            type="button"
            disabled={!canRequestPreview.value || previewRequestedIds.value.has(agent.id)}
            onClick={() => void requestPreview(agent)}
          >
            プレビューを頼む
          </button>
        )}
        <button type="button" onClick={() => navigate(agentHash(projectId, agent.id), 'GUI')}>
          会話を開く
        </button>
      </footer>
    </article>
  )
}

export function IsolatedAgents() {
  const agent = getSelectedAgent()
  if (!agent) return null
  return (
    <>
      {isolatedAgentsOf(agent).map((isolated) => (
        <IsolatedAgentCard key={isolated.id} agent={isolated} projectId={agent.projectId} />
      ))}
    </>
  )
}

export function IsolatedScope() {
  const agent = getSelectedAgent()
  if (!agent?.isolation) return null
  const { folder, shown, tools } = agent.isolation
  const log = conversationLog.value
  return (
    <div class="isolated-scope">
      <VisibleScope
        folder={agent.isolation.agentCreatesFolder ? '' : folder}
        shown={shown}
        tools={tools}
      />
      <button type="button" onClick={() => openAccessLog(agent.id)}>
        <StrokeIcon path={listIconPath} size={18} />
        <span>実行履歴</span>
        {log && <UsageSummary log={log} />}
        <StrokeIcon path="m9 18 6-6-6-6" size={16} />
      </button>
    </div>
  )
}

export function IsolatedBadge({ agentId }: { agentId: string }) {
  return (
    <button type="button" class="isolated-badge" onClick={() => openAccessLog(agentId)}>
      <span>
        <StrokeIcon path={boxIconPath} size={16} />
        <span>隔離中</span>
      </span>
    </button>
  )
}
