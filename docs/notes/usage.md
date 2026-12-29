# 利用枠

- 値は各 CLI の読み取り専用の機能から得る。資格情報ファイルは読まず、内部 API も直接呼ばない。CLI の出力にはアカウント情報が含まれるため、保存・ログ出力・応答への転記はしない（`src/server/usage/`）。
- CLI を機械的に呼び続けないよう、サーバーに周期タイマーを置かない。ブラウザからの要求時だけ、自動は10分、手動は1分の間隔を空けて取得する。間隔は全端末で共有する（`src/server/usage/usage.ts`）。
- エージェントの作業中の再取得は、ブラウザが1分ごとに前回の取得時刻を見て判断する。10分周期のタイマーにすると、わずかなずれでサーバーの間隔制限に当たり、次の取得が20分後になることがある（`src/client/usage/usage-store.ts`）。
- Claude Code は未ログインでも `/usage` が成功するため先に `claude auth status --json` で判定し、取得時にユーザーの hook やプラグインが動かないよう `--safe-mode` を付ける（`src/server/usage/claude.ts`）。
- `/usage` の出力はテキスト形式のため、`TZ=UTC` で起動して「Current session」と「Current week (all models)」の行だけを読む（`src/server/usage/claude.ts`）。
- agy は未ログインで `/usage` を実行するとログイン待ちで止まるおそれがあるため、先に `agy models` で判定する。`3p-` で始まる枠は Claude の利用枠で、リセット時刻を持たないことがある。この枠を読めなくても Gemini の枠は表示する（`src/server/usage/agy.ts`）。
- Codex の `primary` は5時間枠とは限らない。枠の種類は `windowDurationMins` で見分ける（`src/server/usage/codex.ts`）。
- 最新版は GitHub Releases ではなく、更新時に実際に入る版の配布元（Claude Code と Codex は npm の `latest`、agy は公式インストーラーが読む manifest）から得る。GitHub を見ると、配布前の版を案内して更新しても通知が消えないことがある（`src/server/usage/latest-version.ts`）。
- agy の manifest の URL は `https://antigravity.google/cli/install.sh` に書かれた値で、変わると agy の通知だけが出なくなる（`src/server/usage/latest-version.ts`）。
