import { useState } from 'hono/jsx'
import type { McpTool, RemoteMcpServer } from '../../shared/mcp'
import { failures } from '../settings/remote-mcp'
import { checkRemoteMcp, remoteMcpChecks, remoteMcpServers } from '../settings/remote-mcp-store'
import type { Selection } from './folder-selection'
import { requestTools, setToolsUsable } from './isolated-request-store'
import { CheckMark, SubpageTitle } from './scope-parts'
import { Spinner } from './status-icon'
import { StrokeIcon, refreshIconPath } from './stroke-icon'
import './isolated-tools.css'

function listedTools(server: string, chosen: string[]): McpTool[] {
  const check = remoteMcpChecks.value[server]
  const offered = check && check !== 'checking' && check.ok ? check.tools : []
  const missing = chosen.filter((name) => !offered.some((tool) => tool.name === name))
  return [...offered, ...missing.map((name) => ({ name }))]
}

function selectionOf(tools: McpTool[], chosen: string[]): Selection {
  if (!chosen.length) return 'none'
  return tools.every(({ name }) => chosen.includes(name)) ? 'all' : 'some'
}

function ServerState({ server }: { server: RemoteMcpServer }) {
  const check = remoteMcpChecks.value[server.name]
  if (check === 'checking') return <Spinner />
  if (!check || check.ok) return null
  return <span class="tool-server-failure">{failures[check.reason].label}</span>
}

function ToolRow({
  tool: { name, description },
  chosen,
  onToggle,
}: {
  tool: McpTool
  chosen: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      class="usable-tool"
      aria-pressed={chosen ? 'true' : 'false'}
      onClick={onToggle}
    >
      <span>
        <span>{name}</span>
        {description && <small>{description}</small>}
      </span>
      <CheckMark selection={chosen ? 'all' : 'none'} />
    </button>
  )
}

function ToolServer({ server }: { server: RemoteMcpServer }) {
  const [open, setOpen] = useState(true)
  const chosen = requestTools.value.find((item) => item.server === server.name)?.tools ?? []
  const check = remoteMcpChecks.value[server.name]
  const tools = listedTools(server.name, chosen)
  const selection = selectionOf(tools, chosen)
  const failed = check !== 'checking' && check?.ok === false
  return (
    <div class="tool-server">
      <div class="row-line scope-row" style={{ '--depth': '0' }}>
        <button
          type="button"
          class="tree-row"
          aria-expanded={tools.length ? String(open) : undefined}
          disabled={!tools.length}
          onClick={() => setOpen(!open)}
        >
          {!!tools.length && <StrokeIcon path="m9 6 6 6-6 6" size={18} strokeWidth={2} />}
          <span class="file-name">{server.name}</span>
          <ServerState server={server} />
          {selection === 'some' && (
            <span class="scope-detail">
              {chosen.length} / {tools.length}
            </span>
          )}
        </button>
        {failed && (
          <button type="button" class="scope-toggle" onClick={() => void checkRemoteMcp(server)}>
            <StrokeIcon path={refreshIconPath} size={18} />
          </button>
        )}
        {!failed && !!tools.length && (
          <button
            type="button"
            class="scope-toggle"
            aria-pressed={selection === 'all' ? 'true' : 'false'}
            onClick={() =>
              setToolsUsable(
                server,
                tools.map(({ name }) => name),
                selection !== 'all',
              )
            }
          >
            <CheckMark selection={selection} />
          </button>
        )}
      </div>
      {open &&
        tools.map((tool) => (
          <ToolRow
            key={tool.name}
            tool={tool}
            chosen={chosen.includes(tool.name)}
            onToggle={() => setToolsUsable(server, [tool.name], !chosen.includes(tool.name))}
          />
        ))}
    </div>
  )
}

export function IsolatedToolsPage({ onBack }: { onBack: () => void }) {
  const servers = remoteMcpServers.value?.filter(({ enabled }) => enabled) ?? []
  return (
    <form class="dialog-subpage scope-page">
      <SubpageTitle title="利用可能なツール" onBack={onBack} />
      <div class="dialog-body">
        <small>
          選択したツールは確認なしで自動実行されます。課金や外部送信を伴う場合があり、実行内容は「実行履歴」に記録されます
        </small>
        <div class="scope-tree">
          {servers.map((server) => (
            <ToolServer key={server.name} server={server} />
          ))}
        </div>
      </div>
      <footer>
        <button type="button" onClick={onBack}>
          完了
        </button>
      </footer>
    </form>
  )
}
