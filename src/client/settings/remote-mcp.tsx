import type { RemoteMcpCheck, RemoteMcpFailure } from '../../shared/mcp'
import { useRef, useState } from 'hono/jsx'
import { DialogFrame, showDialog } from '../dialog'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon, plusIconPath, trashIconPath } from '../projects/stroke-icon'
import { ToggleSwitch } from '../toggle-switch'
import { McpError, ToolList } from './mcp'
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
  reorderRemoteMcp,
  savingRemoteMcp,
  selectedRemoteMcp,
  selectRemoteMcp,
  setRemoteMcpEnabled,
} from './remote-mcp-store'
import { RefreshButton, SettingsGroup, SettingsLayout } from './settings-layout'
import { leaveSettingsPage, openSettingsPage } from './settings-page-store'
import { SortableRow } from './sortable-row'

export const failures: Record<RemoteMcpFailure, { label: string; hint: string }> = {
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

function CheckResult({
  enabled,
  check,
}: {
  enabled: boolean
  check?: RemoteMcpCheck | 'checking'
}) {
  if (!enabled) return <span class="mcp-status">無効</span>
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

function AddMcpDialog({
  dialogRef,
  onClose,
}: {
  dialogRef: { current: HTMLDialogElement | null }
  onClose: () => void
}) {
  const draft = remoteMcpDraft.value
  const saving = savingRemoteMcp.value
  const invalidFields = remoteMcpInvalidFields.value
  return (
    <DialogFrame dialogRef={dialogRef} className="add-mcp" preventCancel={saving} onClose={onClose}>
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          if (await addRemoteMcp()) dialogRef.current?.close()
        }}
      >
        <strong>MCP を追加</strong>
        <div class="dialog-body">
          <label>
            名前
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
          <label>
            URL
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
          <small class="settings-note">認証なしの Streamable HTTP だけに対応しています</small>
          {remoteMcpError.value && <McpError>{remoteMcpError.value}</McpError>}
        </div>
        <footer>
          <button type="button" disabled={saving} onClick={() => dialogRef.current?.close()}>
            キャンセル
          </button>
          <button disabled={saving || !draft.name.trim() || !draft.url.trim()}>
            {saving && <Spinner />}追加して確認
          </button>
        </footer>
      </form>
    </DialogFrame>
  )
}

export function RegisteredMcpPage() {
  const servers = remoteMcpServers.value
  const checks = remoteMcpChecks.value
  const dialog = useRef<HTMLDialogElement>(null)
  const [adding, setAdding] = useState(false)

  return (
    <SettingsLayout
      page="registered-mcp"
      title="動的 MCP"
      action={
        <RefreshButton
          loading={Object.values(checks).includes('checking')}
          onRefresh={() => void loadRemoteMcp()}
        />
      }
    >
      {!adding && remoteMcpError.value && <McpError>{remoteMcpError.value}</McpError>}
      <SettingsGroup note="有効な MCP は、エージェントを追加するときに選べます">
        {!!servers?.length && (
          <ul class="sortable-list">
            {servers.map((server) => (
              <SortableRow
                key={server.name}
                id={server.name}
                enabled={server.enabled}
                reorder={reorderRemoteMcp}
                onOpen={() => {
                  selectRemoteMcp(server)
                  openSettingsPage('registered-mcp/detail')
                }}
              >
                <span class="mcp-server-body">
                  <span class="mcp-server-name">{server.name}</span>
                  <span class="mcp-server-url">{server.url}</span>
                  <span class="mcp-server-meta">
                    <CheckResult enabled={server.enabled} check={checks[server.name]} />
                  </span>
                </span>
              </SortableRow>
            ))}
          </ul>
        )}
        <button
          type="button"
          class="settings-row settings-command"
          onClick={() => {
            dismissRemoteMcpError()
            setAdding(true)
            showDialog(dialog.current)
          }}
        >
          <StrokeIcon path={plusIconPath} size={18} />
          MCP を追加
        </button>
      </SettingsGroup>
      <AddMcpDialog
        dialogRef={dialog}
        onClose={() => {
          dismissRemoteMcpError()
          setAdding(false)
        }}
      />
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
        server?.enabled && (
          <RefreshButton
            loading={check === 'checking'}
            onRefresh={() => void checkRemoteMcp(server)}
          />
        )
      }
    >
      {server && (
        <>
          <SettingsGroup
            note={server.enabled && result && !result.ok ? failures[result.reason].hint : undefined}
          >
            <div class="settings-row">
              <span class="mcp-server-body">
                <span class="mcp-server-url">{server.url}</span>
                <span class="mcp-server-meta">
                  <CheckResult enabled={server.enabled} check={check} />
                </span>
              </span>
            </div>
          </SettingsGroup>
          <SettingsGroup note="無効にすると、エージェントを追加するときの候補に出なくなります。隔離エージェントでは、すぐに使えなくなります">
            <ToggleSwitch
              label="有効"
              on={server.enabled}
              disabled={savingRemoteMcp.value}
              onChange={(on) => void setRemoteMcpEnabled(server.name, on)}
            />
          </SettingsGroup>
          {server.enabled && result?.ok && <ToolList tools={result.tools} />}
          {remoteMcpError.value && <McpError>{remoteMcpError.value}</McpError>}
          <SettingsGroup note="登録を削除しても、この MCP を選んで追加したエージェントでは引き続き使えます。隔離エージェントでは、すぐに使えなくなります">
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
