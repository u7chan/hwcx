import type { Child } from 'hono/jsx'
import { useRef } from 'hono/jsx'
import { tokenExpiresAt } from '../../shared/isolation'
import { providerLabels, type Provider } from '../../shared/project'
import { Dialog, showDialog } from '../dialog'
import { CopyButton } from '../projects/copy-button'
import { ProviderIcon } from '../projects/provider-icons'
import { projectsState } from '../projects/projects-store'
import { StrokeIcon, infoIconPath, keyIconPath, trashIconPath } from '../projects/stroke-icon'
import { ToggleSwitch } from '../toggle-switch'
import {
  askingConsent,
  isolationError,
  isolationSettings,
  removeToken,
  replacingToken,
  saveToken,
  savingIsolation,
  setIsolationEnabled,
  tokenDraft,
  tokenNotice,
} from './isolation-store'
import { SaveButton, SettingsGroup, SettingsLabel, SettingsLayout } from './settings-layout'
import { openSettingsPage } from './settings-page-store'
import './isolation.css'

const issueCommand = 'claude setup-token'

function formatDate(time: number) {
  const date = new Date(time)
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

function ProviderLabel({ id }: { id: Provider }) {
  return (
    <span class="settings-label isolation-provider">
      <ProviderIcon id={id} />
      <span>{providerLabels[id]}</span>
    </span>
  )
}

function Consent() {
  return (
    <div class="isolation-consent">
      <strong>登録した長期トークンを、隔離したエージェントに渡します</strong>
      <ul>
        <li>隔離したエージェントは、渡したトークンを読めます</li>
        <li>通信先は制限しますが、トークンの持ち出しは防ぎきれません</li>
        <li>普段のログインは渡しません</li>
      </ul>
      <div>
        <button
          type="button"
          disabled={savingIsolation.value}
          onClick={() => {
            askingConsent.value = false
          }}
        >
          キャンセル
        </button>
        <button
          type="button"
          class="primary"
          disabled={savingIsolation.value}
          onClick={() => void setIsolationEnabled(true)}
        >
          承諾してオンにする
        </button>
      </div>
    </div>
  )
}

function UnavailableProvider({ id }: { id: Provider }) {
  return <ToggleSwitch label={<ProviderLabel id={id} />} on={false} disabled onChange={() => {}} />
}

export function IsolationPage() {
  const claude = isolationSettings.value?.claude
  const notice = tokenNotice(claude?.tokenRegisteredAt)
  return (
    <SettingsLayout page="isolation" title="隔離モード">
      <p class="settings-note">
        選んだフォルダーだけを見せて、別のエージェントに作らせます。ここでオンにした CLI
        は、会話の「＋」から「隔離エージェントに依頼」で使えます。普段のエージェントには影響しません
      </p>
      {isolationError.value && <span role="alert">{isolationError.value}</span>}
      <SettingsGroup note="オフにすると、隔離エージェントは新しく起動・再開できなくなります。動作中のものは止まりません">
        <ToggleSwitch
          label={<ProviderLabel id="claude" />}
          on={!!claude?.enabled}
          disabled={!claude || savingIsolation.value}
          onChange={(on) => {
            if (on && !claude?.agreed) askingConsent.value = true
            else void setIsolationEnabled(on)
          }}
        />
        {askingConsent.value && <Consent />}
        {claude?.enabled && (
          <button
            type="button"
            class="settings-row"
            onClick={() => openSettingsPage('isolation/token')}
          >
            <SettingsLabel icon={keyIconPath}>長期トークン</SettingsLabel>
            <span class="settings-row-note" data-tone={notice.tone}>
              {notice.text}
            </span>
            <StrokeIcon path="m9 18 6-6-6-6" size={16} />
          </button>
        )}
      </SettingsGroup>
      <SettingsGroup>
        <UnavailableProvider id="agy" />
        <UnavailableProvider id="codex" />
        <div class="settings-row isolation-pending">
          <StrokeIcon path={infoIconPath} size={18} />
          <span>まだ使えません</span>
        </div>
      </SettingsGroup>
    </SettingsLayout>
  )
}

function Fact({ label, children }: { label: string; children: Child }) {
  return (
    <div class="settings-row">
      <SettingsLabel>{label}</SettingsLabel>
      {children}
    </div>
  )
}

function TokenForm() {
  return (
    <>
      <SettingsGroup
        title="1. ターミナルで発行する"
        note="ブラウザで承認すると、1年間使えるトークンが表示されます"
      >
        <div class="settings-row isolation-command">
          <code>{issueCommand}</code>
          <CopyButton text={issueCommand} />
        </div>
      </SettingsGroup>
      <section class="settings-group">
        <h3>2. 表示されたトークンを貼り付ける</h3>
        <input
          type="password"
          value={tokenDraft.value}
          disabled={savingIsolation.value}
          autocomplete="off"
          autocapitalize="none"
          spellcheck={false}
          onInput={(event) => {
            tokenDraft.value = (event.target as HTMLInputElement).value
            isolationError.value = ''
          }}
        />
        {isolationError.value && <span role="alert">{isolationError.value}</span>}
        <p class="settings-note">
          保存する前に、使えるトークンかを短いリクエストで確かめます。暗号化して保存し、保存後は表示しません
        </p>
      </section>
    </>
  )
}

function isolatedAgentCount() {
  const state = projectsState.value
  if (state.status !== 'ready') return 0
  return state.projects.flatMap(({ agents }) => agents).filter(({ isolation }) => isolation).length
}

function TokenDetails({ registeredAt }: { registeredAt: number }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const notice = tokenNotice(registeredAt)
  const count = isolatedAgentCount()
  return (
    <>
      {isolationError.value && <span role="alert">{isolationError.value}</span>}
      <SettingsGroup note="期限は登録日から1年後の目安です。30日前から、この画面と依頼の画面で知らせます">
        <Fact label="状態">
          <span class="settings-row-note" data-tone={notice.tone}>
            {notice.text}
          </span>
        </Fact>
        <Fact label="登録日">
          <span class="settings-row-note">{formatDate(registeredAt)}</span>
        </Fact>
        <Fact label="期限の目安">
          <span class="settings-row-note">{formatDate(tokenExpiresAt(registeredAt))}</span>
        </Fact>
      </SettingsGroup>
      <div class="settings-commands">
        <button
          type="button"
          onClick={() => {
            replacingToken.value = true
          }}
        >
          新しく登録し直す
        </button>
        <button
          type="button"
          class="danger"
          disabled={savingIsolation.value}
          onClick={() => showDialog(dialog.current)}
        >
          <StrokeIcon path={trashIconPath} size={18} />
          削除
        </button>
      </div>
      <Dialog
        dialogRef={dialog}
        title="長期トークンを削除しますか？"
        confirmLabel="削除"
        onClose={() => {
          if (dialog.current?.returnValue === 'confirm') void removeToken()
        }}
      >
        {count
          ? `隔離エージェントが${count}件あります。動作中のものは続きますが、次の起動と再開はできなくなります`
          : '登録し直すまで、隔離エージェントは使えなくなります'}
      </Dialog>
    </>
  )
}

export function IsolationTokenPage() {
  const registeredAt = isolationSettings.value?.claude.tokenRegisteredAt
  const editing = !registeredAt || replacingToken.value
  return (
    <SettingsLayout
      page="isolation/token"
      title="長期トークン"
      busy={editing && savingIsolation.value}
      action={
        editing && (
          <SaveButton
            saving={savingIsolation.value}
            unsaved={!!tokenDraft.value.trim()}
            onSave={saveToken}
          />
        )
      }
    >
      {editing ? <TokenForm /> : <TokenDetails registeredAt={registeredAt} />}
    </SettingsLayout>
  )
}
