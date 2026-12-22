import type { RemoteMcpCheck, RemoteMcpFailure, RemoteMcpServer } from '../../shared/mcp'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon, infoIconPath, refreshIconPath, warningIconPath } from '../projects/stroke-icon'
import { ToolList } from './mcp'
import {
  addRemoteMcp,
  checkRemoteMcp,
  dismissRemoteMcpError,
  editRemoteMcpDraft,
  loadRemoteMcp,
  remoteMcpChecks,
  remoteMcpDraft,
  remoteMcpError,
  remoteMcpInvalidFields,
  remoteMcpServers,
  removeRemoteMcp,
  savingRemoteMcp,
} from './remote-mcp-store'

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

function NotLinkedNotice() {
  return (
    <div class="mcp-notice">
      <StrokeIcon path={infoIconPath} size={18} />
      <span>今は登録と疎通確認だけできます。エージェントからはまだ使えません</span>
    </div>
  )
}

function RemoteMcpError() {
  if (!remoteMcpError.value) return null
  return (
    <div class="mcp-error" role="alert">
      <StrokeIcon path={warningIconPath} size={18} />
      <span>{remoteMcpError.value}</span>
    </div>
  )
}

export function RemoteMcpSubpage({
  onBack,
  onClose,
  onSelect,
}: {
  onBack: () => void
  onClose: () => void
  onSelect: (server: RemoteMcpServer) => void
}) {
  const servers = remoteMcpServers.value
  const checks = remoteMcpChecks.value
  const draft = remoteMcpDraft.value
  const saving = savingRemoteMcp.value
  const invalidFields = remoteMcpInvalidFields.value
  const checking = Object.values(checks).includes('checking')

  return (
    <form
      class="dialog-subpage mcp-subpage"
      onSubmit={(event) => {
        event.preventDefault()
        void addRemoteMcp()
      }}
    >
      <strong class="mcp-header">
        <button type="button" class="dialog-back" onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          リモート MCP
        </button>
        <button
          type="button"
          class="mcp-refresh"
          disabled={checking}
          onClick={() => void loadRemoteMcp()}
        >
          {checking ? <Spinner size={18} /> : <StrokeIcon path={refreshIconPath} size={18} />}
        </button>
      </strong>
      <div class="dialog-body">
        <NotLinkedNotice />
        {!!servers?.length && (
          <div class="mcp-list">
            {servers.map((server) => (
              <button
                key={server.name}
                type="button"
                class="mcp-server"
                onClick={() => {
                  dismissRemoteMcpError()
                  onSelect(server)
                }}
              >
                <span class="mcp-server-body">
                  <span class="mcp-server-name">{server.name}</span>
                  <span class="mcp-server-url">{server.url}</span>
                  <span class="mcp-server-meta">
                    <CheckResult check={checks[server.name]} />
                  </span>
                </span>
                <span class="mcp-server-tools">
                  <StrokeIcon path="m9 18 6-6-6-6" size={16} />
                </span>
              </button>
            ))}
          </div>
        )}
        <label class="settings-group">
          <span class="settings-label">名前</span>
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
        <label class="settings-group">
          <span class="settings-label">URL</span>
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
        <small class="mcp-note">認証なしの Streamable HTTP だけに対応しています</small>
        <RemoteMcpError />
        <button class="mcp-add" disabled={saving || !draft.name.trim() || !draft.url.trim()}>
          追加して確認
        </button>
      </div>
      <footer>
        <button type="button" onClick={onClose}>
          閉じる
        </button>
      </footer>
    </form>
  )
}

export function RemoteMcpDetailSubpage({
  server,
  onBack,
}: {
  server: RemoteMcpServer
  onBack: () => void
}) {
  const check = remoteMcpChecks.value[server.name]
  const checking = check === 'checking'

  return (
    <form method="dialog" class="dialog-subpage mcp-subpage">
      <strong class="mcp-header">
        <button type="button" class="dialog-back" onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          <span class="mcp-back-title">{server.name}</span>
        </button>
        <button
          type="button"
          class="mcp-refresh"
          disabled={checking}
          onClick={() => void checkRemoteMcp(server)}
        >
          {checking ? <Spinner size={18} /> : <StrokeIcon path={refreshIconPath} size={18} />}
        </button>
      </strong>
      <div class="dialog-body">
        <div class="mcp-server-body">
          <span class="mcp-server-url">{server.url}</span>
          <span class="mcp-server-meta">
            <CheckResult check={check} />
          </span>
        </div>
        {check && check !== 'checking' && !check.ok && (
          <small class="mcp-note">{failures[check.reason].hint}</small>
        )}
        {check && check !== 'checking' && check.ok && <ToolList tools={check.tools} />}
        <RemoteMcpError />
        <button
          type="button"
          class="mcp-remove"
          disabled={savingRemoteMcp.value}
          onClick={async () => {
            if (await removeRemoteMcp(server.name)) onBack()
          }}
        >
          登録を削除
        </button>
      </div>
      <footer>
        <button>閉じる</button>
      </footer>
    </form>
  )
}
