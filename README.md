# hwcx

hwcx は、herdr-core を使ってブラウザから複数のエージェントを管理・操作するオーケストレーションツールです。

前身の [hwc](https://github.com/u7chan/hwc) は、Herdr CLI の画面を Web 上に再現する仕組みでした。
そのため、TUI の承認確認の表示や操作手順が変わるたびに、ブラウザから操作できなくなることがありました。
Web 側で対応しても、次の CLI 更新で同じ問題が起きることもありました。

こうした仕様変更の影響を減らすため、hwcx では herdr-core を直接利用しています。

## PIN認証

初回はブラウザで6桁のPINを登録するとログインできます。LAN内で最初に登録した人がPINを決めます。
登録済みのPINはサーバーの端末で `bun run pin` を実行すると確認できます。
登録したPINと署名鍵は `~/.local/state/hwcx/auth.json` に保存します。
ログインは30日間有効です。ログアウトまたは期限切れで、同じログインを使っている全タブのTUI接続が閉じます。
別のログインとCodexのプロセスは維持されます。
ログアウトしたセッションの識別子と有効期限を `~/.local/state/hwcx/revoked.json` に保存し、再起動後も無効にします。

HTTPではPINやCookieが暗号化されないため、信頼できるLAN内でのみ使用してください。

## Codex TUI

`sandbox` → `Codex` → `TUI` で、herdr-core の端末 `hwcx-sandbox` に接続します。
端末がなければ `gpt-6-luna`、推論強度 `medium` で Codex CLI を起動します。
GUIへの切り替えやブラウザを閉じても端末は残ります。

新しい環境では `hc` とログイン済みの `codex` を用意し、検証用リポジトリを作成します。

```sh
git init -b main ~/.local/share/hwcx/sandbox
```

PINを知る人は同じ端末の表示と操作を共有します。作業ディレクトリは権限の隔離を保証しません。
