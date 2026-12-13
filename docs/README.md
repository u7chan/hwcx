# hwcx の仕様

## PIN 認証

初回はブラウザで hwcx を開き、6桁の数字を入力して「PINを登録」を押すと、そのままログインできます。以降は同じ PIN でログインします。有効期間は30日間です。

HTTP では PIN や Cookie が暗号化されないため、信頼できる LAN 内でのみ使用してください。また、初回およびリセット後は、最初に登録した人が全員の PIN を決めます。

### PIN を忘れたとき・変更するとき

1. 既存の TUI 接続を閉じるため、hwcx サーバーを停止します。
2. サーバーを起動したユーザーで、プロジェクトのルートから `bun run clear-pin` を実行します。
3. サーバーを起動し、ブラウザでページを再読み込みして新しい PIN を登録します。

PIN をリセットすると `~/.local/state/hwcx/auth.json` に保存された PIN と署名鍵が削除され、全員のログインが無効になります。

### ログアウト

ログアウトするかログインの有効期限が切れると、同じログインを使っている全タブの TUI 接続が閉じます。一方で、別のログインと Codex のプロセスは維持されます。

ログアウトしたセッションの識別子と有効期限は `~/.local/state/hwcx/revoked.json` に保存されるため、再起動後もそのセッションは無効なままになります。

## Codex TUI

`sandbox` → `Codex` → `TUI` で、herdr-core の端末 `hwcx-sandbox` に接続します。端末がなければ `gpt-6-luna`、推論強度 `medium` で Codex CLI を起動します。GUI へ切り替えたり、ブラウザを閉じたりしても端末は残ります。

新しい環境では `hc` とログイン済みの `codex` を用意し、検証用リポジトリを作成します。

```sh
git init -b main ~/.local/share/hwcx/sandbox
```

PIN を知っている人は同じ端末の表示と操作を共有します。作業ディレクトリは権限の隔離を保証しません。

## Claude Code

ログイン済みの `claude` を用意し、`sandbox` → `Claude Code` → `TUI` を開きます。専用端末 `hwcx-sandbox-claude` で `claude --model haiku` が起動します。初回は作業フォルダーを確認し、信頼できる場合に限り矢印と Enter で承認してください。

GUI に戻るとメッセージを送信できます。権限の確認には TUI を使います。GUI は Claude Code の `sessions` と `projects` のローカル記録から、現在の会話と sandbox の直近20件の履歴を読み取ります。
