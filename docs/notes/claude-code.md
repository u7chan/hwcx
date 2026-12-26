# Claude Code

## セッション・モデル・使用量

- プラグインディレクトリの引数は、既存の端末と照合するため `src/server` から見た相対表記のまま渡す。表記を変えると、起動済みの端末を同じエージェントの端末と判定できなくなる（`src/server/providers/commands.ts`）。
- Claude Code のモデルは `session.start` で取得し、メインの `turn.step` ごとにリクエストのモデルとエフォートで更新する。初回送信までは GUI の起動設定で補い、送信後にエフォートが省略された場合は表示しない。コンテキスト使用量とは更新のタイミングが異なるため、同じディレクトリの `<sessionId>.model.json` に保存する。
- `/clear`・`/resume`・`/branch` で会話が新しいセッション ID に切り替わっても `session.start` は発火しない。そのため `session.load` の `next` が新しい ID を返した後に、モデルとコンテキスト使用量を保存し直す（`claude-mod/hooks/register.mjs`）。
- ステータスラインの `used_percentage` は、v2.1.336 からモデルの上限ではなく自動圧縮ウィンドウ（100万トークンのモデルでは標準で40万）に対する割合になった。hwcx の割合はモデルの上限に対する値のため、両者は一致しない。実際に圧縮が始まる目安は、`$.session.usage` に `breakdown` を渡したときだけ `autoCompactThreshold` で得られる。自動圧縮がオフのときは値がない（`claude-mod/hooks/register.mjs`）。
- 起動直後の `$.session.usage` は使用トークン数を返さず、`autoCompactThreshold` も標準の設定では実際と違う値になることがある（Opus で 367,000 のはずが 967,000）。そのため使用量は会話の記録から求め、自動圧縮の目安は使用トークン数と一緒に保存されたものだけを使う（`src/server/providers/claude.ts`）。
- プロンプトキャッシュの期限は、会話の記録から求める。応答はブロックごとに複数行へ分かれ、どの行にも同じ `usage` が入るため、要求ごとに1回だけ数える。読み込みだけの応答は、1時間と5分のどちらのキャッシュに当たったか区別できないため、同じモデル・エフォートで追跡中の期限内に送った場合だけ延長する。5分の書き込みを含む応答では期限を出さない。圧縮と `/model`・`/effort` でキャッシュは切れる（`src/server/providers/claude-cache.ts`）。
- 初期化応答のモデル一覧では、最新版を指す別名（`opus`・`sonnet`・`fable`・`haiku`）の後ろに、旧バージョンが `claude-` で始まる ID で並ぶ。選択肢には `claude-` で始まらない別名だけを出す。別名の並びはグレード順ではないため、カタログの説明（Fable が最難関向け、Haiku が最速）に沿って Fable・Opus・Sonnet・Haiku の順に並べ替える（`src/server/providers/models.ts`）。
- 削除したワークツリーの会話は、起動中の TUI の `/resume` では見つからない。`--fork-session` で起動し直すと最初の送信まで記録ファイルができず、空の会話に見えるため、記録の `sessionId` と `cwd` を書き換えて今の作業先に複製してから `/resume` を送る（`src/server/providers/claude-project-threads.ts`、#54）。

## 会話の記録とツール

- 手動圧縮の完了時に、開始時刻が付いた `/compact` が `compact_boundary` の後に記録される。開始時刻が区切り以前なら、会話には発言を先に表示する（`src/server/providers/claude.ts`）。
- `!` で実行したコマンドは、`<bash-input>` と、続く `<bash-stdout>`・`<bash-stderr>` で囲まれたユーザー発言として記録される（`src/server/providers/claude.ts`）。
- Bash ツールの記録には所要時間がない。呼び出し（`tool_use`）の行と結果（`tool_result`）の行の `timestamp` の差を所要時間とするため、権限の確認待ちも含まれる。1つの応答で複数のツールを呼ぶと、呼び出しの行は生成された順に書かれ、実行は応答の生成が終わってから始まる。そのため、すぐ終わるコマンドでも1秒以上と測られることがある（`src/server/providers/claude.ts`）。
- Bash ツールの結果には終了コードの項目もない。失敗（`is_error`）のときだけ、本文の先頭に `Exit code N` が入る。`grep` の一致なしのように、Claude Code が失敗とみなさない終了コードは `toolUseResult.returnCodeInterpretation`（`No matches found` など）に解釈だけが残り、`is_error` にならず、終了コードも取れない（`src/server/providers/claude.ts`）。
- スラッシュコマンドは、`<command-name>`・`<command-message>`・`<command-args>` を並べたユーザー発言として記録される。出力は続く `<local-command-stdout>` に入り、ANSI エスケープを含むことがある（`src/server/providers/claude.ts`）。
- 作業中に送った発言は、ツール実行の合間に読み取られると、ユーザー発言ではなく `attachment` 行の `queued_command` として記録される。応答の後に読み取られたときは、通常のユーザー発言になる。`queued_command` にはタスクの完了通知や別のエージェントからの連絡も入るため、`origin.kind` が `human` のものだけを表示する（`src/server/providers/claude.ts`）。
- 応答を終えた後に届いたバックグラウンドタスクの通知は、`origin.kind` が `task-notification` のユーザー発言として記録され、エージェントの次のターンを始める。本文は `<task-notification>` で囲まれ、タスク名は `<summary>` の引用符の中に入る（`src/server/providers/claude.ts`）。
- 記録の各行の `cwd` は、エージェントが Bash で `cd` すると移動先に変わる。記録フォルダーの名前は `/a-b` と `/a/b` で同じになるため、会話の作業フォルダーは最初の行の `cwd` だけで照合する（`src/server/providers/claude.ts`）。
- 利用上限などの API エラーは、`isApiErrorMessage` の付いた通常の返答として会話の記録に残る。失敗として扱わないと正常に終わったように見え、完了を待つ依頼の予約が送られる（`src/server/providers/claude.ts`）。
- 会話の題名は会話の記録に `type: "ai-title"` として追記される。会話が長くなると末尾の読み取り範囲から外れるため、最後に見つけた題名を保持して補う（`src/server/providers/claude.ts`）。

## 状態・中断・権限

- 権限モードはモデル行のすぐ下に `⏸ manual mode on` や `⏵⏵ auto mode on (shift+tab to cycle)` の形で表示される。manual のときもこの行は出る（`src/server/providers/model-info.ts`）。
- 返答が始まる前に中断すると、送った発言が TUI の入力欄へ戻り、残しておくと次の送信内容とつながってしまう。複数行や長い文は `[Pasted text #1 +3 lines]` のように略されるため、本文は会話の記録から取得して GUI に返し、入力欄は Ctrl+C 1回で消す。入力欄が空のときの Ctrl+C は終了の操作になるため、記録上の最後の発言が入力欄に残っていることを確かめてから送る。なお、待機中の発言があるときは、入力欄に戻さず続けて読み取る（`src/server/providers/claude.ts`、`src/server/terminal/messages.ts`）。
- バックグラウンドのシェルや Monitor が残っていると、応答を終えても端末の状態は `working` のままで、`status.msg` が `1 shell still running` や `1 monitor still running` になる。この文言のときは完了として扱わないと、開発サーバーを残しただけで処理中が終わらない。サブエージェントを待つ間は文言のない `working` で、作業が続いているため完了にしない（`src/server/terminal/terminal.ts`）。
- その間は hc の `turn` が増えず、次のターンが始まっても `status_ms` は最初のターンの開始時刻のまま変わらない。`turn_duration` の行も短いターンでは記録されないため、開始と終了の時刻は、`origin.kind` が `human` の最後の発言と最後の応答から求める（`src/server/providers/claude.ts`、`src/server/messaging/delegation-reservations.ts`）。

### 権限確認

調査・実測の記録は #30 を参照。

- 権限の確認待ちの間は実行前のツール呼び出しが会話の記録に書かれないため、内容は `classic.PermissionRequest` で保存する。フックが返事をすると TUI の確認に代わって決まるため、必ず `next` に渡す（`claude-mod/hooks/register.mjs`）。
- 保存した確認の内容は消さないため、確認待ちになった時刻より前のものは使わない（`src/server/conversation/permission-request.ts`）。

## スキルと MCP

- `skill_listing` は `isInitial` が付いた行だけがスキルの全件で、以降の行は追加分だけになる。最後の行だけを読むと、元の一覧が消える（`src/server/providers/claude.ts`）。
- MCP のツールは、後から読み込むものが `deferred_tools_delta` に差分で、最初から読み込むものが `prompt_snapshot` に分かれて残る。片方だけを読むと、使える MCP が欠ける（`src/server/providers/claude.ts`）。
- MCP のツール名 `mcp__<サーバー>__<ツール>` は、サーバー名にも `__` を使えるため、名前だけでは区切りが決まらない。エージェントに渡したサーバー名との最長一致を優先する（`src/server/providers/claude.ts`）。
- 会話の記録にはスキルの名前だけが残り、保存場所は残らない。どこにもファイルがなく、プラグインの接頭辞も付かない名前はビルトインとみなす。claude.ai から同期したスキルには、プラグインと同じ形の `anthropic-skills:` が付く（`src/server/providers/claude.ts`）。
- ビルトインの MCP は、設定ファイルにも記録にも出どころが残らないため、名前の一覧で判定する。一覧にない名前は、設定から消された MCP と区別できないため「その他」にする（`src/server/providers/claude.ts`）。
