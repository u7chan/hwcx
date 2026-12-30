# CLI の起動

## CLI の起動

- 再起動時は、終了する前に再開対象の会話 ID を確定させる。Codex の端末タイトルに出る ID は途中で切れることがあるため、app-server の一覧から完全な ID を引く。発言のない会話は CLI が保存しておらず再開できないため、ID を渡さずに起動する（`src/server/terminal/terminal.ts`）。
- 未起動時も直前の会話を表示・再開できるよう、エージェントごとに最後に観測した完全な会話 ID を `agent-sessions.json` に保存する。履歴を読めなかっただけのときは、会話なしとみなすと保存 ID が消えるため再起動を失敗にする（`src/server/projects/sessions.ts`、`src/server/projects/routes.ts`）。
- Antigravity を保存済みの会話で起動するときはロック前に `/new` を送らないよう初期会話を作らず、再起動後も会話 ID がない場合だけ `/new` を送る（`src/server/projects/startup.ts`、`src/server/projects/routes.ts`）。
- ホスト起動直後は `hc` の起動が hwcx より遅れることがあるため、起動時の端末一覧取得は失敗時に数回リトライする（`src/server/projects/startup.ts`）。
- 起動してから会話を特定できるまで、Codex は2秒ほど、Claude Code は1秒弱かかる。この間を確認待ちと区別するため、端末の起動から5秒間は「起動中」として扱う（`src/server/terminal/terminal.ts`）。
- フォルダーの信頼確認が出ている間、Claude Code と Antigravity の状態は blocked になるが、Codex の状態は空のままで、hc のイベントも出ない。そのため5秒後に状態を読み直し、会話が見つからなければ TUI での確認を案内する（`src/server/conversation/events.ts`）。
- エージェントの終了中は、CLI が落ちてから端末が消えるまで会話を特定できず、信頼確認待ちと同じ状態に見える。一覧に「TUI確認」が一瞬出ないよう、終了処理が済むまで画面には直前の状態を出し続ける（`src/client/projects/agent-status-store.ts`）。
- Codex と Claude Code は信頼済みリポジトリから作ったワークツリーでは確認を出さないが、Antigravity はパス完全一致でワークツリーごとに確認を出すため、起動時は常に `--settings` の `trustedWorkspaces` に作業先を渡す（設定ファイルには保存されない）。更新前に起動済みの端末を見失わないよう、照合では `trustedWorkspaces` なしの引数も受け入れる（`src/server/providers/commands.ts`）。
- 未信頼フォルダーでは3つの CLI とも会話 ID なしで信頼確認を出し、確認文言は信頼後も履歴に残るため画面の末尾20行だけで判定する（`src/server/terminal/trust.ts`）。
- Claude Code は初期選択が `No, exit` のため承認項目が選ばれたことを確かめてから Enter を送り、文言が `repository` のときはワークツリー起動でも元リポジトリ全体が信頼されるため元リポジトリのパスを GUI に出す（`src/server/terminal/trust.ts`、`src/server/terminal/messages.ts`）。
- Codex（0.180.0）もワークツリーでは元リポジトリ全体を信頼するが、見出しは変わらず、注記の `Trusting will apply to the repository root` でしか見分けられない。注記は端末の幅で折り返すため、改行をまたいで照合する（`src/server/providers/providers.ts`）。
- Antigravity は信頼後も会話 ID がないままのため、idle になってから `/new` を送る（`src/server/terminal/messages.ts`）。
- モデル一覧の取得は3つの CLI を起動するため4秒ほどかかる。画面は開いたときの一覧を使い続けるので、エージェント追加時の検証では期限切れの一覧も使い、選んだモデルがないときだけ取り直す（`src/server/projects/routes.ts`）。
- 権限モードの起動引数には、エージェント追加時に選べないモードも残す。そのモードで保存済みのエージェントが、起動も起動済みの端末との照合もできなくなるため（`src/server/providers/commands.ts`）。

## スキルの無効化

- スキル無効化の起動引数は Claude Code が `--disallowedTools Skill`、Codex が `-c skills.include_instructions=false` で、固定値のため起動済み端末の照合にそのまま使える。どちらもグローバル・プロジェクト・`.system`・プラグイン由来すべてを対象とし、人が明示する `/スキル名` や `$スキル名` は動く（`src/server/providers/commands.ts`）。
- Claude Code の `--disable-slash-commands` は TUI の `/clear`・`/resume` まで動かなくなるため使わない（`src/server/providers/commands.ts`）。
- Antigravity（1.6.1）は起動引数や `--settings` でスキルを外せず、`.agents/skills.json` の `exclude` はワークツリー内を書き換える必要があるため対象外とする（`src/server/providers/commands.ts`）。
- グローバルのスキルだけを外す方法は、3つの CLI とも読み込み先を差し替えられず、スキルの走査と個別の指定が必要になるため採らない（#14）。
- スキルをオフにしても、スキルのファイルはディスクに残り、頼まれればモデルは探して読む。ファイルまで隠す方法（Claude Code の `Read` の拒否、mount namespace や bwrap で覆う、root で分ける）は、Bash で回避できるか、この環境の制約で動かないか、hwcx に sudo が必要になるため採らない。どの方法でも、sudo や docker の権限を持つエージェントには外せる。

## 自動圧縮

- Codex CLI は圧縮のしきい値をコンテキスト長の90%以内に制限する。しきい値だけを指定しても、既定が27.2万のモデルでは70万まで延ばせない（#140）。
- 「長め」の起動引数 `--autocompact` は、起動済みの端末との照合にも使う。設定で長さを変えても端末を見失わないよう、照合では値を無視し、引数の有無だけを比べる（`src/server/providers/commands.ts`）。追加後の切り替えでも、設定は古い端末を閉じてから保存する（`src/server/terminal/terminal.ts`）。
- 開いたままの会話の配信も端末を起動引数で照合するため、更新のたびに設定を読み直す。接続時の設定を使い続けると、切り替え後の端末を見失う（`src/server/conversation/routes.ts`）。
- 圧縮は指定した値の約3.3万トークン手前で始まるため、画面では 40万・70万・100万 を 37万・67万・97万 と案内する。値を変えるときは文言も直す（`src/client/settings/app-settings-store.ts`）。
- 「標準」を `settings.json` の `autoCompactWindow` に書くときは、優先される `modelSettings` のモデルごとの値も消す。Claude Code の `/autocompact` や、40万への変更を確かめる画面の「Keep」は、モデルごとの値を書く（`src/server/providers/claude-settings.ts`）。
- `settings.json` は MCP の切り替えと並行して更新すると先の変更が消えるため、読み込みから置き換えまでを1件ずつ行う。リンクのときは実体を置き換え、リンク切れなら書かない（`src/server/providers/claude-settings.ts`）。
- 「標準」と「長め」の選択肢は、どう選んでも「長め」のほうが短くならない範囲にする（`src/shared/app-settings.ts`）。
- 起動時に `settings.json` をそろえるのは `HWCX_SERVER=1` のときだけにする。常にそろえると、確認用に別のサーバーを起動しただけで、普段の設定が書き換わる（`src/server/index.tsx`）。

## システムプロンプト

- 本文は、Claude Code に `--append-system-prompt=`、Codex に `-c developer_instructions=` で渡す。設定を変えても起動済みの端末を見失わないよう、照合ではこの引数を除いて比べる（`src/server/system-prompt/system-prompt.ts`、`src/server/providers/commands.ts`）。
- 再開した会話では、Claude Code も Codex も、新しい引数を渡しても圧縮までは最初の本文を使い続ける。そのため、古いかどうかは起動引数だけでなく会話の記録で判定する（`src/server/terminal/terminal.ts`）。
- 使用済み本文は Claude Code の `prompt_snapshot`（`attachment` 行）と Codex の developer 発言・`compacted` の `replacement_history` に残る。前後の文と区別する `<hwcx-system-prompt>` の目印を変えると、過去の会話がすべて古いと判定される（`src/server/providers/claude.ts`、`src/server/providers/codex.ts`）。
- Claude Code の圧縮直後は、次の発言まで `prompt_snapshot` が書かれない。次に使われるのは起動引数の本文なので、圧縮より前の記録は使わない（`src/server/providers/claude.ts`）。
- Antigravity（1.6.1）には相当する引数がないため、プラグインの `rules/AGENTS.md` に書く。起動中もルールを読み直すため、保存時に書き換えると次の発言でプロンプトキャッシュがすべて切れる。そのため起動時にだけ書き、古いかどうかはこのファイルの本文で判定する（`src/server/messaging/config.ts`）。
- Antigravity（1.6.1）は、ルールのファイルを約 24,000 バイトで切り捨てる。hwcx の指示と合わせても日本語の全文が収まるよう、本文の上限を 7,000 字にしている（`src/shared/system-prompt.ts`）。
- 実行環境の情報にバージョンを入れると、ツールを更新するたびに全エージェントが古いと判定される。そのため、めったに変わらない項目だけにする（`src/server/runtime/runtime.ts`）。
