import type { RemoteMcpCheck, RemoteMcpFailure } from '../../shared/mcp'
import { StrokeIcon, plusIconPath, trashIconPath } from '../projects/stroke-icon'
import { McpError, ToolList } from './mcp'
import {
  addRemoteMcp,
  checkRemoteMcp,
  editRemoteMcpDraft,
  loadRemoteMcp,
  remoteMcpChecks,
  remoteMcpDraft,
  remoteMcpError,
  remoteMcpInvalidFields,
  remoteMcpServers,
  removeRemoteMcp,
  savingRemoteMcp,
  selectedRemoteMcp,
  selectRemoteMcp,
} from './remote-mcp-store'
import { RefreshButton, SettingsGroup, SettingsLabel, SettingsLayout } from './settings-layout'
import { leaveSettingsPage, openSettingsPage } from './settings-page-store'

const failures: Record<RemoteMcpFailure, { label: string; hint: string }> = {
  unreachable: {
    label: '接続できません',
    hint: 'サーバーが動いているか、URL のホストとポートが正しいか確認してください',
  },
  timeout: {
    label: '応答がありません',
    hint: '時間内に応答がありませんでした。サーバーの状態を確認してください',
  },
  'not-mcp': {
    label: 'MCP として応答しません',
    hint: 'URL のパスと、Streamable HTTP に対応しているかを確認してください',
  },
  'tools-failed': {
    label: 'ツールを取得できません',
    hint: '接続はできました。MCP サーバーの tools/list を確認してください',
  },
}

function CheckResult({ check }: { check?: RemoteMcpCheck | 'checking' }) {
  if (!check) return <span class="mcp-status">未確認</span>
  if (check === 'checking') return <span class="mcp-status">確認中</span>
  if (!check.ok)
    return (
      <>
        <span class="mcp-status" data-tone="danger">
          {failures[check.reason].label}
        </span>
        {check.httpStatus && <span>HTTP {check.httpStatus}</span>}
      </>
    )
  return (
    <>
      <span class="mcp-status" data-tone="ok">
        接続済み
      </span>
      <span class="mcp-tool-count">{check.tools.length} ツール</span>
      <span class="mcp-tool-count">{check.elapsedMs} ms</span>
    </>
  )
}

export function RegisteredMcpPage() {
  const servers = remoteMcpServers.value
  const checks = remoteMcpChecks.value
  const draft = remoteMcpDraft.value
  const saving = savingRemoteMcp.value
  const invalidFields = remoteMcpInvalidFields.value

  return (
    <SettingsLayout
      page="registered-mcp"
      title="HWCX に登録した MCP"
      action={
        <RefreshButton
          loading={Object.values(checks).includes('checking')}
          onRefresh={() => void loadRemoteMcp()}
        />
      }
    >
      {!!servers?.length && (
        <SettingsGroup note="使うかどうかは、エージェントを追加するときに選びます">
          {servers.map((server) => (
            <button
              key={server.name}
              type="button"
              class="settings-row"
              onClick={() => {
                selectRemoteMcp(server)
                openSettingsPage('registered-mcp/detail')
              }}
            >
              <span class="mcp-server-body">
                <span class="mcp-server-name">{server.name}</span>
                <span class="mcp-server-url">{server.url}</span>
                <span class="mcp-server-meta">
                  <CheckResult check={checks[server.name]} />
                </span>
              </span>
              <StrokeIcon path="m9 18 6-6-6-6" size={16} />
            </button>
          ))}
        </SettingsGroup>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void addRemoteMcp()
        }}
      >
        <SettingsGroup title="追加する" note="認証なしの Streamable HTTP だけに対応しています">
          <label class="settings-row settings-field">
            <SettingsLabel>名前</SettingsLabel>
            <input
              value={draft.name}
              data-invalid={String(invalidFields.includes('name'))}
              disabled={saving}
              autoCapitalize="none"
              autoComplete="off"
              spellcheck={false}
              placeholder="例: image-generator"
              onInput={(event) =>
                editRemoteMcpDraft({ name: (event.target as HTMLInputElement).value })
              }
            />
          </label>
          <label class="settings-row settings-field">
            <SettingsLabel>URL</SettingsLabel>
            <input
              value={draft.url}
              data-invalid={String(invalidFields.includes('url'))}
              disabled={saving}
              inputMode="url"
              autoCapitalize="none"
              autoComplete="off"
              spellcheck={false}
              placeholder="http://192.0.2.10:8000/mcp"
              onInput={(event) =>
                editRemoteMcpDraft({ url: (event.target as HTMLInputElement).value })
              }
            />
          </label>
          {remoteMcpError.value && <McpError>{remoteMcpError.value}</McpError>}
          <button
            class="settings-row settings-command"
            disabled={saving || !draft.name.trim() || !draft.url.trim()}
          >
            <StrokeIcon path={plusIconPath} size={18} />
            追加して確認
          </button>
        </SettingsGroup>
      </form>
    </SettingsLayout>
  )
}

export function RegisteredMcpDetailPage() {
  const server = selectedRemoteMcp.value
  const check = server ? remoteMcpChecks.value[server.name] : undefined
  const result = check === 'checking' ? undefined : check

  return (
    <SettingsLayout
      page="registered-mcp/detail"
      title={server?.name ?? ''}
      action={
        server && (
          <RefreshButton
            loading={check === 'checking'}
            onRefresh={() => void checkRemoteMcp(server)}
          />
        )
      }
    >
      {server && (
        <>
          <SettingsGroup note={result && !result.ok ? failures[result.reason].hint : undefined}>
            <div class="settings-row">
              <span class="mcp-server-body">
                <span class="mcp-server-url">{server.url}</span>
                <span class="mcp-server-meta">
                  <CheckResult check={check} />
                </span>
              </span>
            </div>
          </SettingsGroup>
          {result?.ok && <ToolList tools={result.tools} />}
          {remoteMcpError.value && <McpError>{remoteMcpError.value}</McpError>}
          <SettingsGroup note="登録を削除しても、この MCP を選んで追加したエージェントでは引き続き使えます">
            <button
              type="button"
              class="settings-row settings-command danger"
              disabled={savingRemoteMcp.value}
              onClick={async () => {
                if (await removeRemoteMcp(server.name)) leaveSettingsPage()
              }}
            >
              <StrokeIcon path={trashIconPath} size={18} />
              登録を削除
            </button>
          </SettingsGroup>
        </>
      )}
    </SettingsLayout>
  )
}
