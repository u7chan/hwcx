# 実装メモ

コードの名前だけでは伝わらない、外部 CLI・hc・ブラウザなどの挙動に依存する事情をまとめる。作業する領域のファイルだけを読む。

## 書き方

- 変えると壊れる理由だけを1項目1〜2文で書く。手順やコードを読めば分かることは書かない。
- 調査や実測の記録は Issue に残し、参照が必要な項目だけに番号を添える。同じ Issue の番号を各行に繰り返さず、まとまった記録はファイル冒頭や見出しの直下に1回だけ書く。
- 新しい領域のファイルを足したら、下の一覧にも載せる。
- 対応するコードを消したら、項目も消す。

## 一覧

- [ブラウザと画面](browser.md) — ブラウザ、端末の表示、全画面のファイルプレビュー、設定画面
- [Hono と Prism](frontend-libraries.md) — hono/jsx/dom の描画と Prism の色分け
- [hc（herdr-core）](hc.md) — 端末への送信、状態、プロセスの特定
- [CLI の起動](cli-startup.md) — 再開する会話、信頼確認、スキルの無効化、自動圧縮、システムプロンプト
- [Codex](codex.md) — Codex の記録の形と app-server
- [Claude Code](claude-code.md) — Claude Code の記録の形、モデル、キャッシュ
- [入力欄の候補](slash-items.md) — 3つの CLI に問い合わせるスキルとコマンドの一覧
- [Antigravity（agy）](antigravity.md) — Antigravity の transcript、ロック、中断
- [コンテキスト圧縮](compaction.md) — 圧縮中の判定と使用量
- [エージェント間通信](messaging.md) — MCP での送受信とプレビューの決まり
- [MCP サーバー一覧の取得](mcp.md) — 3つの CLI の MCP 一覧と有効・無効の切り替え、リモート MCP の疎通確認
- [利用枠](usage.md) — 利用枠の取得
- [認証と HTML プレビュー](security.md) — ログインの Cookie、Origin の確認、sandbox、`.env` の編集
- [環境変数](environment.md) — `hwcx-env` での受け渡し、出力の伏せ字、暗号化
- [通知](notifications.md) — Web Push の購読、送信、Service Worker
- [サーバーの負荷](host-load.md) — CPU とメモリの使用率
- [隔離エージェント（コンテナとファイル）](isolation.md) — マウント、見せるフォルダーの複製、HOME とリンクの保護
- [隔離エージェント（中継とログ）](isolation-relay.md) — 認証・通信の中継、接続先の記録、MCP ツール中継、生成物
- [隔離エージェント（CLI とログイン）](isolation-cli.md) — Claude Code・Antigravity・Codex の隔離固有の挙動と ChatGPT ログイン
- [Git](git.md) — Git の操作と状態の取得
- [自己再起動](self-restart.md) — 画面からの再起動
- [Bun](bun.md) — サーバーの実行環境に依存する事情
- [Docker のビルドキャッシュ](docker-cache.md) — 回収見込みの取得と削除
- [一時ファイルの使用量](temp-usage.md) — `/tmp` の使用量と空き容量の取得
