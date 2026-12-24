# MCP サーバー一覧の取得

- サーバーの作業フォルダーのまま CLI を起動すると、`.mcp.json` などのプロジェクト固有の MCP が混ざる。そのため、空の一時フォルダーを作業フォルダーにして起動する（`src/server/mcp/mcp.ts`）。
- Codex の `mcpServerStatus/list` は、コネクタをまとめて `codex_apps` という1つのサーバーとして返す。そのため、ツールの `_meta.connector_id` でコネクタごとに分ける。また、`config.apps` で無効にしたコネクタも返すため、有効かどうかは `config/read` の設定と突き合わせて判断する（`src/server/mcp/codex.ts`）。
- Claude Code の `claude mcp list` は、パイプに出しても制御文字が混ざるため使わず、`stream-json` の `mcp_status` で取る。`mcp_toggle` はプロジェクト単位の設定にしか保存されないため、全体の切り替えは `settings.json` の `disableClaudeAiConnectors` と `deniedMcpServers` に書く。こうして無効にした項目は `mcp_status` から消えるため、`settings.json` を読んで無効の項目として補う（`src/server/mcp/claude.ts`）。
- Antigravity の `agy mcp list` には `--json` がなく、人向けの表示は解析が不安定なため使わない。`~/.gemini/config/mcp_config.json` と `agy plugin list --json` を読む（`src/server/mcp/agy.ts`）。
- MCP の設定や CLI のエラー出力には、トークンを含む URL やヘッダーが入りうる。そのため、クライアントには `name`・`source`・`status`・`tools` だけを返し、CLI の `stderr` は返さない。取得には Bun の既定の10秒より長くかかることがあるため、`/api/mcp/*` だけは30秒まで待つ（`src/server/mcp/`、`src/server/app.tsx`）。
- リモート MCP の応答は、サーバーによって JSON と SSE のどちらでも届く。SSE は返答のあとも接続が開いたままのことがあり、空のイベントや通知が先に届くこともあるため、終わりを待たず、リクエストと同じ `id` の返答が届いた時点で読み終える（`src/server/mcp/remote-check.ts`）。
- リモート MCP の名前は、エージェントに渡すときに Codex の設定キー（`mcp_servers.<名前>`）になる。`.` や空白が入ると別のキーとして読まれるため、英数字・`-`・`_` に限る（`src/server/mcp/remote-routes.ts`）。
- エージェントに渡したリモート MCP の URL は端末の起動引数に入り、保存済みの内容と一致しない端末は拒否される。そのため、登録の一覧を参照せず、追加した時点の名前と URL をエージェント側に控える（`src/server/projects/routes.ts`、`src/server/messaging/config.ts`）。
- エージェントごとの一覧は、作業フォルダーで CLI を起動して取得せず、会話の記録から読む。`claude -p` はフォルダーの信頼確認を飛ばすため、確認前のリポジトリの設定が読み込まれるおそれがある（`src/server/conversation/routes.ts`）。
