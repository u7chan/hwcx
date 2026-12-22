import type { McpErrorCode, McpServer, McpSource, McpStatus, McpTool } from '../../shared/mcp'
import { providerLabels, type Provider } from '../../shared/project'
import { ProviderIcon } from '../projects/provider-icons'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon, refreshIconPath, warningIconPath } from '../projects/stroke-icon'
import { ToggleSwitch } from '../toggle-switch'
import {
  mcpByProvider,
  mcpProvider,
  refreshMcp,
  selectMcpProvider,
  toggleMcpConnectors,
  toggleMcpServer,
} from './mcp-store'

const mcpIconPath = 'M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z'
const connectorIconPath = 'M6 18a4.5 4.5 0 0 1-.8-8.9A7 7 0 0 1 18.5 10a4 4 0 0 1-.5 8Z'
const remoteIconPath =
  'M5 3h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM5 13h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2ZM7 7h.01M7 17h.01'
const providers = Object.keys(providerLabels) as Provider[]

const sourceLabels: Record<McpSource, string> = {
  builtin: 'ビルトイン',
  user: 'ユーザー',
  plugin: 'プラグイン',
  connector: 'コネクタ',
}

const connectorSectionLabels: Partial<Record<Provider, string>> = {
  codex: 'ChatGPT コネクタ',
  claude: 'claude.ai コネクタ',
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

function RemoteMcpRow({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" class="settings-link" onClick={onOpen}>
      <span class="settings-label">
        <StrokeIcon path={remoteIconPath} size={18} />
        <span>リモート MCP</span>
      </span>
      <span class="settings-link-note">準備中</span>
      <StrokeIcon path="m9 18 6-6-6-6" size={16} />
    </button>
  )
}

function ServerContent({
  server,
  inlineTools = false,
  showSource = true,
}: {
  server: McpServer
  inlineTools?: boolean
  showSource?: boolean
}) {
  return (
    <span class="mcp-server-body">
      <span class="mcp-server-name">{server.name}</span>
      <span class="mcp-server-meta">
        <span class="mcp-status" data-tone={statusTones[server.status]}>
          {statusLabels[server.status]}
        </span>
        {showSource && <span>{sourceLabels[server.source]}</span>}
        {inlineTools && server.tools !== undefined && (
          <span class="mcp-inline-tools">
            <span class="mcp-tool-count">{server.tools.length} ツール</span>
            <StrokeIcon path="m9 18 6-6-6-6" size={14} />
          </span>
        )}
      </span>
    </span>
  )
}

function ServerList({
  provider,
  servers,
  pendingToggles,
  showSource = true,
  onSelectServer,
}: {
  provider: Provider
  servers: McpServer[]
  pendingToggles: ReadonlySet<string>
  showSource?: boolean
  onSelectServer: (server: McpServer) => void
}) {
  return (
    <div class="mcp-list">
      {servers.map((server, index) => {
        const key = `${server.source}:${server.toggleId ?? server.name}:${index}`
        if (server.toggleId !== undefined) {
          const toggleKey = `${server.source}:${server.toggleId}`
          const toggleDisabled = pendingToggles.has(toggleKey) || pendingToggles.has('connectors')
          return (
            <div
              key={key}
              class="mcp-server mcp-server-toggleable"
              data-disabled={String(server.enabled === false)}
            >
              {server.tools !== undefined ? (
                <button
                  type="button"
                  class="mcp-server-main-btn"
                  onClick={() => onSelectServer(server)}
                >
                  <ServerContent server={server} inlineTools showSource={showSource} />
                </button>
              ) : (
                <div class="mcp-server-main-btn">
                  <ServerContent server={server} showSource={showSource} />
                </div>
              )}
              <button
                type="button"
                class="mcp-toggle"
                aria-pressed={server.enabled ? 'true' : 'false'}
                disabled={toggleDisabled}
                onClick={() => void toggleMcpServer(provider, server)}
              >
                <span class="toggle-track" />
              </button>
            </div>
          )
        }
        return server.tools !== undefined ? (
          <button key={key} type="button" class="mcp-server" onClick={() => onSelectServer(server)}>
            <ServerContent server={server} showSource={showSource} />
            <span class="mcp-server-tools">
              <span class="mcp-tool-count">{server.tools.length} ツール</span>
              <StrokeIcon path="m9 18 6-6-6-6" size={16} />
            </span>
          </button>
        ) : (
          <div key={key} class="mcp-server">
            <ServerContent server={server} showSource={showSource} />
          </div>
        )
      })}
    </div>
  )
}

export function McpSubpage({
  onBack,
  onOpenRemote,
  onSelectServer,
}: {
  onBack: () => void
  onOpenRemote: () => void
  onSelectServer: (server: McpServer) => void
}) {
  const provider = mcpProvider.value
  const state = mcpByProvider.value[provider]
  const servers = state.servers
  const hasConnectorSection = state.connectorsEnabled !== undefined
  const coreServers = servers
    ? hasConnectorSection
      ? servers.filter((server) => server.source !== 'connector')
      : servers
    : []
  const connectorServers =
    servers && hasConnectorSection ? servers.filter((server) => server.source === 'connector') : []

  return (
    <form method="dialog" class="dialog-subpage mcp-subpage">
      <strong class="mcp-header">
        <button type="button" class="dialog-back" onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          MCP
        </button>
        <button
          type="button"
          class="mcp-refresh"
          disabled={state.loading || state.pendingToggles.size > 0}
          onClick={refreshMcp}
        >
          {state.loading ? <Spinner size={18} /> : <StrokeIcon path={refreshIconPath} size={18} />}
        </button>
      </strong>
      <div class="mcp-remote-link">
        <RemoteMcpRow onOpen={onOpenRemote} />
      </div>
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
        {state.toggleError && (
          <div class="mcp-error" role="alert">
            <StrokeIcon path={warningIconPath} size={18} />
            <span>{state.toggleError}</span>
          </div>
        )}
        {servers === null ? (
          state.loading && (
            <div class="mcp-loading" role="status">
              <Spinner />
            </div>
          )
        ) : (
          <>
            <ServerList
              provider={provider}
              servers={coreServers}
              pendingToggles={state.pendingToggles}
              onSelectServer={onSelectServer}
            />
            {hasConnectorSection && (
              <div class="mcp-connectors">
                <ToggleSwitch
                  label={
                    <span class="settings-label">
                      <StrokeIcon path={connectorIconPath} size={18} />
                      <span>{connectorSectionLabels[provider] ?? 'コネクタ'}</span>
                    </span>
                  }
                  on={state.connectorsEnabled === true}
                  disabled={state.pendingToggles.size > 0 || state.loading}
                  onChange={(on) => void toggleMcpConnectors(provider, on)}
                />
                {state.connectorsEnabled && connectorServers.length > 0 && (
                  <ServerList
                    provider={provider}
                    servers={connectorServers}
                    pendingToggles={state.pendingToggles}
                    showSource={false}
                    onSelectServer={onSelectServer}
                  />
                )}
              </div>
            )}
            {(hasConnectorSection || servers.some((server) => server.toggleId !== undefined)) && (
              <small class="mcp-note">切り替えはエージェントの再起動後に反映されます</small>
            )}
          </>
        )}
      </div>
      <footer>
        <button>閉じる</button>
      </footer>
    </form>
  )
}

export function ToolList({ tools }: { tools: McpTool[] }) {
  if (tools.length === 0) return <small class="mcp-empty">ツールはありません</small>
  return (
    <ul class="mcp-tools">
      {tools.map((tool, index) => (
        <li key={`${tool.name}:${index}`} class="mcp-tool">
          <code class="mcp-tool-name">{tool.name}</code>
          {tool.description && <p class="mcp-tool-description">{tool.description}</p>}
        </li>
      ))}
    </ul>
  )
}

export function McpToolsSubpage({ server, onBack }: { server: McpServer; onBack: () => void }) {
  return (
    <form method="dialog" class="dialog-subpage mcp-subpage">
      <strong class="mcp-header">
        <button type="button" class="dialog-back" onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          <span class="mcp-back-title">{server.name}</span>
        </button>
      </strong>
      <div class="dialog-body">
        <ToolList tools={server.tools ?? []} />
      </div>
      <footer>
        <button>閉じる</button>
      </footer>
    </form>
  )
}
