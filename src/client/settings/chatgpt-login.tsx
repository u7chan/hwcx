import { useRef } from 'hono/jsx'
import { isLoginExpired, type ChatGptLogin } from '../../shared/isolation'
import { Dialog, showDialog } from '../dialog'
import { StrokeIcon, externalLinkIconPath, refreshIconPath } from '../projects/stroke-icon'
import { Fact, formatDate, isolatedAgentCount } from './isolation'
import {
  callbackDraft,
  changeCallbackDraft,
  chatGptLoginUnavailable,
  chatGptLoginUrl,
  finishChatGptLogin,
  isolationError,
  isolationSettings,
  logInAgain,
  logOutOfChatGpt,
  loggingInAgain,
  loginNotice,
  retryChatGptLogin,
  savingIsolation,
} from './isolation-store'
import { SaveButton, SettingsGroup, SettingsLabel, SettingsLayout } from './settings-layout'

const usageUrl = 'https://chatgpt.com/settings/usage'

function LoginForm({ expired }: { expired: boolean }) {
  const url = chatGptLoginUrl.value
  return (
    <>
      {expired && (
        <p class="settings-note">
          ログインの期限が切れたか、ChatGPT
          の設定で接続が解除されました。もう一度ログインしてください
        </p>
      )}
      <SettingsGroup
        title="1. ChatGPT で許可する"
        note="プランの利用を許可すると、127.0.0.1 の開けないページに移ります。これで正常です"
      >
        {chatGptLoginUnavailable.value ? (
          <button type="button" class="settings-row" onClick={() => void retryChatGptLogin()}>
            <SettingsLabel>もう一度試す</SettingsLabel>
            <StrokeIcon path={refreshIconPath} size={18} />
          </button>
        ) : (
          <a
            class="settings-row"
            href={url || undefined}
            target="_blank"
            rel="noreferrer"
            data-ready={String(!!url)}
          >
            <SettingsLabel>ChatGPT を開く</SettingsLabel>
            <StrokeIcon path={externalLinkIconPath} size={18} />
          </a>
        )}
      </SettingsGroup>
      <section class="settings-group">
        <h3>2. 開けないページのアドレスを貼り付ける</h3>
        <input
          type="text"
          inputmode="url"
          value={callbackDraft.value}
          placeholder="http://127.0.0.1:1455/auth/callback?…"
          disabled={savingIsolation.value}
          autocomplete="off"
          autocapitalize="none"
          spellcheck={false}
          onInput={(event) => changeCallbackDraft((event.target as HTMLInputElement).value)}
        />
        {isolationError.value && <span role="alert">{isolationError.value}</span>}
        <p class="settings-note">
          アドレス欄の内容を、すべてコピーしてください。1回だけ使えるコードが入っているため、ほかの場所には貼り付けないでください
        </p>
      </section>
      {expired && (
        <div class="settings-commands">
          <LogoutButton />
        </div>
      )}
    </>
  )
}

function LogoutButton() {
  const dialog = useRef<HTMLDialogElement>(null)
  const count = isolatedAgentCount('codex')
  return (
    <>
      <button
        type="button"
        class="danger"
        disabled={savingIsolation.value}
        onClick={() => showDialog(dialog.current)}
      >
        ログアウト
      </button>
      <Dialog
        dialogRef={dialog}
        title="ChatGPT からログアウトしますか？"
        confirmLabel="ログアウト"
        onClose={() => {
          if (dialog.current?.returnValue === 'confirm') void logOutOfChatGpt()
        }}
      >
        {count
          ? `Codex の隔離エージェントが${count}件あります。動作中のものも、すぐに応答できなくなります`
          : 'ログインし直すまで、Codex の隔離エージェントは使えなくなります'}
      </Dialog>
    </>
  )
}

function LoginDetails({ login }: { login: ChatGptLogin }) {
  const notice = loginNotice(login)
  return (
    <>
      {isolationError.value && <span role="alert">{isolationError.value}</span>}
      <SettingsGroup note="Codex の隔離エージェントを使うと、期限は30日後まで延びます">
        <div class="settings-row chatgpt-account">
          <SettingsLabel>アカウント</SettingsLabel>
          <span class="settings-row-note">{login.account}</span>
        </div>
        <Fact label="状態">
          <span class="settings-row-note" data-tone={notice.tone}>
            {notice.text}
          </span>
        </Fact>
        <Fact label="ログイン日">
          <span class="settings-row-note">{formatDate(login.loggedInAt)}</span>
        </Fact>
        <Fact label="期限">
          <span class="settings-row-note">{formatDate(login.expiresAt)}</span>
        </Fact>
      </SettingsGroup>
      <SettingsGroup note="ChatGPT の設定で、HWCX が使える量の上限を決められます">
        <a class="settings-row" href={usageUrl} target="_blank" rel="noreferrer">
          <SettingsLabel>利用量と上限</SettingsLabel>
          <StrokeIcon path={externalLinkIconPath} size={18} />
        </a>
      </SettingsGroup>
      <div class="settings-commands">
        <button type="button" onClick={() => void logInAgain()}>
          ログインし直す
        </button>
        <LogoutButton />
      </div>
    </>
  )
}

export function ChatGptLoginPage() {
  const settings = isolationSettings.value
  const login = settings?.codex.login
  const expired = !!login && isLoginExpired(login)
  const editing = !!settings && (!login || expired || loggingInAgain.value)
  return (
    <SettingsLayout
      page="isolation/chatgpt"
      title="ChatGPT ログイン"
      busy={editing && savingIsolation.value}
      action={
        editing && (
          <SaveButton
            label="ログイン"
            saving={savingIsolation.value}
            unsaved={!!callbackDraft.value.trim()}
            onSave={finishChatGptLogin}
          />
        )
      }
    >
      {editing && <LoginForm expired={expired} />}
      {!editing && login && <LoginDetails login={login} />}
      {!settings && isolationError.value && <span role="alert">{isolationError.value}</span>}
    </SettingsLayout>
  )
}
