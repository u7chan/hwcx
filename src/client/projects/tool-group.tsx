import { toggleDetails } from './toggle-details'
import type { HistoryMessage } from './history-store'
import { MessageItem } from './message-item'
import { StrokeIcon } from './stroke-icon'
import './tool-group.css'

export type KeyedMessage = { key: string | number; message: HistoryMessage }
export type ToolRun = { key: string; tools: KeyedMessage[]; inProgress: boolean }

const minimumCollapsedToolCalls = 3

export function isGroupableToolCall(message: HistoryMessage) {
  return (
    (message.ranBy === 'agent' || message.role === 'notification') &&
    !message.exchange &&
    message.turnEndStatus !== 'interrupted' &&
    message.turnEndStatus !== 'failed'
  )
}

export function ToolGroup({ tools, inProgress }: Omit<ToolRun, 'key'>) {
  const collapsible = tools.length >= minimumCollapsedToolCalls && !inProgress
  const failures = tools.filter(
    ({ message }) => message.commandFailed || message.taskStatus === 'failed',
  ).length
  return (
    <details class="tool-group" open={!collapsible}>
      <summary onClick={toggleDetails} hidden={!collapsible}>
        <StrokeIcon path="m9 6 6 6-6 6" size={14} strokeWidth={2.2} />
        ツール {tools.length}件
        {!!failures && <span class="tool-group-failures">失敗 {failures}件</span>}
      </summary>
      {tools.map(({ key, message }) => (
        <MessageItem key={key} message={message} inProgress={inProgress} />
      ))}
    </details>
  )
}
