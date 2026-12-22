import type { Child } from 'hono/jsx'
import type { McpErrorCode, McpServer, McpSource, McpStatus, McpTool } from '../../shared/mcp'
import { providerLabels, type Provider } from '../../shared/project'
import { ProviderIcon } from '../projects/provider-icons'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon, warningIconPath } from '../projects/stroke-icon'
import { ToggleSwitch } from '../toggle-switch'
import {
  mcpByProvider,
  mcpProvider,
  refreshMcp,
  selectedMcpServer,
  selectMcpProvider,
  selectMcpServer,
  toggleMcpConnectors,
  toggleMcpServer,
} from './mcp-store'
import { RefreshButton, SettingsGroup, SettingsLabel, SettingsLayout } from './settings-layout'
import { openSettingsPage } from './settings-page-store'

const connectorIconPath = 'M6 18a4.5 4.5 0 0 1-.8-8.9A7 7 0 0 1 18.5 10a4 4 0 0 1-.5 8Z'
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

export function McpError({ children }: { children: Child }) {
  return (
    <div class="mcp-error" role="alert">
      <StrokeIcon path={warningIconPath} size={18} />
      <span>{children}</span>
    </div>
  )
}

function openTools(server: McpServer) {
  selectMcpServer(server)
  openSettingsPage('cli-mcp/tools')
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
}: {
  provider: Provider
  servers: McpServer[]
  pendingToggles: ReadonlySet<string>
  showSource?: boolean
}) {
  return (
    <>
      {servers.map((server, index) => {
        const key = `${server.source}:${server.toggleId ?? server.name}:${index}`
        if (server.toggleId !== undefined) {
          const toggleKey = `${server.source}:${server.toggleId}`
          const toggleDisabled = pendingToggles.has(toggleKey) || pendingToggles.has('connectors')
          return (
            <div
              key={key}
              class="settings-row mcp-server-toggleable"
              data-disabled={String(server.enabled === false)}
            >
              {server.tools !== undefined ? (
                <button type="button" class="mcp-server-main-btn" onClick={() => openTools(server)}>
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
          <button key={key} type="button" class="settings-row" onClick={() => openTools(server)}>
            <ServerContent server={server} showSource={showSource} />
            <span class="mcp-server-tools">
              <span class="mcp-tool-count">{server.tools.length} ツール</span>
              <StrokeIcon path="m9 18 6-6-6-6" size={16} />
            </span>
          </button>
        ) : (
          <div key={key} class="settings-row">
            <ServerContent server={server} showSource={showSource} />
          </div>
        )
      })}
    </>
  )
}

export function CliMcpPage() {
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
    <SettingsLayout
      page="cli-mcp"
      title="CLI の MCP"
      action={
        <RefreshButton
          loading={state.loading}
          disabled={state.loading || state.pendingToggles.size > 0}
          onRefresh={refreshMcp}
        />
      }
    >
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
      {state.error && <McpError>{errorMessage(provider, state.error)}</McpError>}
      {state.toggleError && <McpError>{state.toggleError}</McpError>}
      {servers === null && state.loading && (
        <div class="settings-loading" role="status">
          <Spinner />
        </div>
      )}
      {servers && (
        <SettingsGroup
          note={
            hasConnectorSection || servers.some((server) => server.toggleId !== undefined)
              ? '切り替えはエージェントの再起動後に反映されます'
              : undefined
          }
        >
          <ServerList
            provider={provider}
            servers={coreServers}
            pendingToggles={state.pendingToggles}
          />
          {hasConnectorSection && (
            <ToggleSwitch
              label={
                <SettingsLabel icon={connectorIconPath}>
                  {connectorSectionLabels[provider] ?? 'コネクタ'}
                </SettingsLabel>
              }
              on={state.connectorsEnabled === true}
              disabled={state.pendingToggles.size > 0 || state.loading}
              onChange={(on) => void toggleMcpConnectors(provider, on)}
            />
          )}
          {state.connectorsEnabled && (
            <ServerList
              provider={provider}
              servers={connectorServers}
              pendingToggles={state.pendingToggles}
              showSource={false}
            />
          )}
        </SettingsGroup>
      )}
    </SettingsLayout>
  )
}

export function ToolList({ tools }: { tools: McpTool[] }) {
  if (tools.length === 0) return <small class="settings-note">ツールはありません</small>
  return (
    <SettingsGroup>
      {tools.map((tool, index) => (
        <div key={`${tool.name}:${index}`} class="settings-row mcp-tool">
          <code class="mcp-tool-name">{tool.name}</code>
          {tool.description && <p class="mcp-tool-description">{tool.description}</p>}
        </div>
      ))}
    </SettingsGroup>
  )
}

export function McpToolsPage() {
  const server = selectedMcpServer.value
  return (
    <SettingsLayout page="cli-mcp/tools" title={server?.name ?? ''}>
      {server && <ToolList tools={server.tools ?? []} />}
    </SettingsLayout>
  )
}
