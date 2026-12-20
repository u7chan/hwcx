import type { McpErrorCode, McpServer, McpSource, McpStatus } from '../../shared/mcp'
import { providerLabels, type Provider } from '../../shared/project'
import { ProviderIcon } from '../projects/provider-icons'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon, refreshIconPath, warningIconPath } from '../projects/stroke-icon'
import { mcpByProvider, mcpProvider, refreshMcp, selectMcpProvider } from './mcp-store'

const mcpIconPath = 'M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z'
const providers = Object.keys(providerLabels) as Provider[]

const sourceLabels: Record<McpSource, string> = {
  builtin: 'ビルトイン',
  user: 'ユーザー',
  plugin: 'プラグイン',
  connector: 'コネクタ',
}

const statusLabels: Record<McpStatus, string> = {
  connected: '接続済み',
  enabled: '有効',
  disabled: '無効',
  pending: '接続中',
  'needs-auth': '認証が必要',
  failed: '接続失敗',
}

const statusTones: Record<McpStatus, string> = {
  connected: 'ok',
  enabled: 'ok',
  disabled: 'muted',
  pending: 'warning',
  'needs-auth': 'warning',
  failed: 'danger',
}

function errorMessage(provider: Provider, error: McpErrorCode) {
  if (error === 'not-installed') return `${providerLabels[provider]} が未導入です`
  return 'MCP 一覧を取得できませんでした'
}

export function McpRow({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" class="settings-link" onClick={onOpen}>
      <span class="settings-label">
        <StrokeIcon path={mcpIconPath} size={18} />
        <span>MCP</span>
      </span>
      <StrokeIcon path="m9 18 6-6-6-6" size={16} />
    </button>
  )
}

function ServerContent({ server }: { server: McpServer }) {
  return (
    <span class="mcp-server-body">
      <span class="mcp-server-name">{server.name}</span>
      <span class="mcp-server-meta">
        <span class="mcp-status" data-tone={statusTones[server.status]}>
          {statusLabels[server.status]}
        </span>
        <span>{sourceLabels[server.source]}</span>
      </span>
    </span>
  )
}

export function McpSubpage({
  onBack,
  onSelectServer,
}: {
  onBack: () => void
  onSelectServer: (server: McpServer) => void
}) {
  const provider = mcpProvider.value
  const state = mcpByProvider.value[provider]
  const servers = state.servers

  return (
    <form method="dialog" class="dialog-subpage mcp-subpage">
      <strong class="mcp-header">
        <button type="button" class="dialog-back" onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          MCP
        </button>
        <button type="button" class="mcp-refresh" disabled={state.loading} onClick={refreshMcp}>
          {state.loading ? <Spinner size={18} /> : <StrokeIcon path={refreshIconPath} size={18} />}
        </button>
      </strong>
      <div class="mcp-providers">
        <div class="provider-options" role="group">
          {providers.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={provider === id ? 'true' : 'false'}
              onClick={() => selectMcpProvider(id)}
            >
              <ProviderIcon id={id} />
              {providerLabels[id]}
            </button>
          ))}
        </div>
      </div>
      <div class="dialog-body">
        {state.error && (
          <div class="mcp-error" role="alert">
            <StrokeIcon path={warningIconPath} size={18} />
            <span>{errorMessage(provider, state.error)}</span>
          </div>
        )}
        {servers === null ? (
          state.loading && (
            <div class="mcp-loading" role="status">
              <Spinner />
            </div>
          )
        ) : (
          <div class="mcp-list">
            {servers.map((server, index) =>
              server.tools !== undefined ? (
                <button
                  key={`${server.source}:${server.name}:${index}`}
                  type="button"
                  class="mcp-server"
                  onClick={() => onSelectServer(server)}
                >
                  <ServerContent server={server} />
                  <span class="mcp-server-tools">
                    <span class="mcp-tool-count">{server.tools.length} ツール</span>
                    <StrokeIcon path="m9 18 6-6-6-6" size={16} />
                  </span>
                </button>
              ) : (
                <div key={`${server.source}:${server.name}:${index}`} class="mcp-server">
                  <ServerContent server={server} />
                </div>
              ),
            )}
          </div>
        )}
      </div>
      <footer>
        <button>閉じる</button>
      </footer>
    </form>
  )
}

export function McpToolsSubpage({ server, onBack }: { server: McpServer; onBack: () => void }) {
  const tools = server.tools ?? []

  return (
    <form method="dialog" class="dialog-subpage mcp-subpage">
      <strong class="mcp-header">
        <button type="button" class="dialog-back" onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          <span class="mcp-back-title">{server.name}</span>
        </button>
      </strong>
      <div class="dialog-body">
        {tools.length === 0 ? (
          <small class="mcp-empty">ツールはありません</small>
        ) : (
          <ul class="mcp-tools">
            {tools.map((tool, index) => (
              <li key={`${tool.name}:${index}`} class="mcp-tool">
                <code class="mcp-tool-name">{tool.name}</code>
                {tool.description && <p class="mcp-tool-description">{tool.description}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <footer>
        <button>閉じる</button>
      </footer>
    </form>
  )
}
