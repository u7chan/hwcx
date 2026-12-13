# orc

## PIN認証

サーバーの端末で `bun run pin` を実行し、表示された6桁のPINでログインします。
初回に生成するPINと署名鍵は `~/.local/state/orc/auth.json` に保存します。
ログインは30日間有効です。ログアウトすると、そのブラウザのCookieを削除します。

HTTPではPINやCookieが暗号化されないため、信頼できるLAN内でのみ使用してください。
