import type { HistoryMessage } from './history-store'
import { MessageItem, TurnNotice } from './message-item'
import { ToolGroup, isGroupableToolCall, type ToolRun } from './tool-group'

export function messageRows(
  messages: HistoryMessage[],
  {
    showTools,
    turnInProgress = false,
    startsPage = () => false,
    workspacePath,
  }: {
    showTools: boolean
    turnInProgress?: boolean
    startsPage?: (id: string) => boolean
    workspacePath?: string
  },
) {
  const currentTurnStart = messages.findLastIndex((message) => message.role === 'user')
  const rows: (HistoryMessage | ToolRun)[] = []
  messages.forEach((message, index) => {
    const previous = rows.at(-1)
    if (!showTools || !isGroupableToolCall(message)) rows.push(message)
    else if (previous && 'tools' in previous && !startsPage(message.id))
      previous.tools.push(message)
    else
      rows.push({
        key: 'tools-' + message.id,
        tools: [message],
        inProgress: turnInProgress && index > currentTurnStart,
      })
  })
  return rows.map((row) => {
    if ('tools' in row)
      return (
        <ToolGroup
          key={row.key}
          tools={row.tools}
          inProgress={row.inProgress}
          workspacePath={workspacePath}
        />
      )
    if (!showTools && (row.ranBy === 'agent' || row.role === 'notification'))
      return <TurnNotice key={row.id} message={row} />
    return <MessageItem key={row.id} message={row} workspacePath={workspacePath} />
  })
}
