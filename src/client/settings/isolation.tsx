import type { Child } from 'hono/jsx'
import { useRef } from 'hono/jsx'
import { tokenExpiresAt, type IsolatedProvider } from '../../shared/isolation'
import { providerLabels, type Provider } from '../../shared/project'
import { Dialog, showDialog } from '../dialog'
import { CopyButton } from '../projects/copy-button'
import { ProviderIcon } from '../projects/provider-icons'
import { projectsState } from '../projects/projects-store'
import { StrokeIcon, keyIconPath, listIconPath, trashIconPath } from '../projects/stroke-icon'
import { ToggleSwitch } from '../toggle-switch'
import {
  askConsent,
  askingConsent,
  changeTokenDraft,
  isolationError,
  isolationSettings,
  loginNotice,
  removeToken,
  replaceToken,
  replacingToken,
  saveToken,
  savingIsolation,
  setIsolationEnabled,
  tokenDraft,
  tokenNotice,
} from './isolation-store'
import {
  SaveButton,
  SettingsGroup,
  SettingsLabel,
  SettingsLayout,
  SettingsLink,
} from './settings-layout'
import { openSettingsPage } from './settings-page-store'
import './isolation.css'

const issueCommand = 'claude setup-token'

export function formatDate(time: number) {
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

const consents: Record<IsolatedProvider, { summary: string; points: string[] }> = {
  claude: {
    summary: '登録した長期トークンを、隔離したエージェントに渡します',
    points: [
      '隔離したエージェントは、渡したトークンを読めます',
      '通信先は制限しますが、トークンの持ち出しは防ぎきれません',
      '普段のログインは渡しません',
    ],
  },
  agy: {
    summary: '普段のログインの認証ファイルを、起動のたびにコピーして渡します',
    points: [
      '隔離したエージェントは、コピーした認証とメールアドレスを読めます',
      '通信先は制限しますが、認証の持ち出しは防ぎきれません。Google のほかのサービスに接続できる場合もあります',
      '普段のログインはそのまま使えます',
    ],
  },
  codex: {
    summary: 'HWCX から ChatGPT にログインし、プランの利用枠で動かします',
    points: [
      'ログイン情報は、隔離したエージェントに渡しません',
      '利用枠は、普段の Codex と共通です',
      'Web 検索と画像の生成は使えません',
      '普段の Codex のログインには影響しません',
    ],
  },
}

function Consent({ provider }: { provider: IsolatedProvider }) {
  const { summary, points } = consents[provider]
  return (
    <div class="isolation-consent">
      <strong>{summary}</strong>
      <ul>
        {points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      <div>
        <button type="button" disabled={savingIsolation.value} onClick={() => askConsent(null)}>
          キャンセル
        </button>
        <button
          type="button"
          class="primary"
          disabled={savingIsolation.value}
          onClick={() => void setIsolationEnabled(provider, true)}
        >
          承諾してオンにする
        </button>
      </div>
    </div>
  )
}

function ProviderSwitch({ provider }: { provider: IsolatedProvider }) {
  const mode = isolationSettings.value?.[provider]
  return (
    <>
      <ToggleSwitch
        label={<ProviderLabel id={provider} />}
        on={!!mode?.enabled}
        disabled={!mode || savingIsolation.value}
        onChange={(on) => {
          if (on && !mode?.agreed) askConsent(provider)
          else void setIsolationEnabled(provider, on)
        }}
      />
      {askingConsent.value === provider && <Consent provider={provider} />}
    </>
  )
}

export function IsolationPage() {
  const settings = isolationSettings.value
  const claude = settings?.claude
  const agy = settings?.agy
  const codex = settings?.codex
  const notice = tokenNotice(claude?.tokenRegisteredAt)
  const login = loginNotice(codex?.login)
  return (
    <SettingsLayout page="isolation" title="隔離モード">
      <p class="settings-note">
        選んだフォルダーだけを見せて、別のエージェントに作らせます。ここでオンにした CLI
        は、会話の「＋」から「隔離エージェントを作成」で使えます。普段のエージェントには影響しません
      </p>
      {isolationError.value && <span role="alert">{isolationError.value}</span>}
      <SettingsGroup>
        <ProviderSwitch provider="claude" />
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
        <ProviderSwitch provider="agy" />
        {agy?.enabled && (
          <div class="settings-row">
            <SettingsLabel icon={keyIconPath}>認証</SettingsLabel>
            <span class="settings-row-note" data-tone={agy.loggedIn ? 'ok' : 'warning'}>
              {agy.loggedIn ? '普段のログインを使用' : '未ログイン'}
            </span>
          </div>
        )}
      </SettingsGroup>
      <SettingsGroup>
        <ProviderSwitch provider="codex" />
        {codex?.enabled && (
          <button
            type="button"
            class="settings-row"
            onClick={() => openSettingsPage('isolation/chatgpt')}
          >
            <SettingsLabel icon={keyIconPath}>ChatGPT ログイン</SettingsLabel>
            <span class="settings-row-note" data-tone={login.tone}>
              {login.text}
            </span>
            <StrokeIcon path="m9 18 6-6-6-6" size={16} />
          </button>
        )}
      </SettingsGroup>
      <SettingsGroup note="隔離エージェントが、どこに接続しようとしたかを確かめられます">
        <SettingsLink
          icon={listIconPath}
          label="実行履歴"
          onOpen={() => openSettingsPage('isolation/log')}
        />
      </SettingsGroup>
      <p class="settings-note">
        オフにすると、その CLI
        の隔離エージェントは新しく起動・再開できなくなります。動作中のものは止まりません
      </p>
    </SettingsLayout>
  )
}

export function Fact({ label, children }: { label: string; children: Child }) {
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
          onInput={(event) => changeTokenDraft((event.target as HTMLInputElement).value)}
        />
        {isolationError.value && <span role="alert">{isolationError.value}</span>}
        <p class="settings-note">
          保存する前に、使えるトークンかを短いリクエストで確かめます。暗号化して保存し、保存後は表示しません
        </p>
      </section>
    </>
  )
}

export function isolatedAgentCount(cli: IsolatedProvider) {
  const state = projectsState.value
  if (state.status !== 'ready') return 0
  return state.projects
    .flatMap(({ agents }) => agents)
    .filter(({ provider, isolation }) => isolation && provider === cli).length
}

function TokenDetails({ registeredAt }: { registeredAt: number }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const notice = tokenNotice(registeredAt)
  const count = isolatedAgentCount('claude')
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
        <button type="button" onClick={replaceToken}>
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
          ? `Claude Code の隔離エージェントが${count}件あります。動作中のものは続きますが、次の起動と再開はできなくなります`
          : '登録し直すまで、Claude Code の隔離エージェントは使えなくなります'}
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
