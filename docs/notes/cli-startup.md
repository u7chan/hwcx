# CLI の起動

## CLI の起動

- 再起動時は、終了する前に再開対象の会話 ID を確定させる。Codex の端末タイトルに出る ID は途中で切れることがあるため、app-server の一覧から完全な ID を引く。発言のない会話は CLI が保存しておらず再開できないため、ID を渡さずに起動する（`src/server/terminal/terminal.ts`）。
- 未起動になっても直前の会話を表示・再開できるよう、エージェントごとに最後に観測した完全な会話 ID を `agent-sessions.json` に保存する。Antigravity を保存済みの会話で起動するときは、ロックを取る前に `/new` を送らないよう、初期の会話を作らない。再起動しても会話を再開しなかったときは、会話 ID がないままになるため `/new` を送る。履歴を読めなかっただけのときは、会話がないものとして扱うと保存した ID を消してしまうため、再起動を失敗にする（`src/server/projects/sessions.ts`、`src/server/projects/startup.ts`、`src/server/projects/routes.ts`）。
- ホスト起動直後は `hc` の起動が hwcx より遅れることがあるため、起動時の端末一覧取得は失敗時に数回リトライする（`src/server/projects/startup.ts`）。
- 起動してから会話を特定できるまで、Codex は2秒ほど、Claude Code は1秒弱かかる。この間を確認待ちと区別するため、端末の起動から5秒間は「起動中」として扱う（`src/server/terminal/terminal.ts`）。
- フォルダーの信頼確認が出ている間、Claude Code と Antigravity の状態は blocked になるが、Codex の状態は空のままで、hc のイベントも出ない。そのため5秒後に状態を読み直し、会話が見つからなければ TUI での確認を案内する（`src/server/conversation/events.ts`）。
- Codex と Claude Code は信頼済みリポジトリから作ったワークツリーでは確認を出さないが、Antigravity はパス完全一致でワークツリーごとに確認を出すため、起動時は常に `--settings` の `trustedWorkspaces` に作業先を渡す（設定ファイルには保存されない）。更新前に起動済みの端末を見失わないよう、照合では `trustedWorkspaces` なしの引数も受け入れる（`src/server/providers/commands.ts`）。
- 未信頼のフォルダーで起動すると、3つの CLI はどれも会話 ID がないまま信頼確認を表示する。Claude Code だけは初期選択が `No, exit` のため、GUI の「信頼する」では承認の項目が選ばれたことを画面で確かめてから Enter を送る。確認の文言は信頼後も画面の履歴に残るため、画面の末尾20行だけで判定する。Claude Code の文言は `folder` と `repository` の2通りあり、`repository` のときはワークツリーで起動しても元のリポジトリ全体が信頼されるため、GUI には元のリポジトリのパスを出す。Antigravity は信頼後も会話 ID がないままなので、idle になってから `/new` を送る（`src/server/terminal/trust.ts`、`src/server/terminal/messages.ts`）。
- モデル一覧の取得は3つの CLI を起動するため4秒ほどかかる。画面は開いたときの一覧を使い続けるので、エージェント追加時の検証では期限切れの一覧も使い、選んだモデルがないときだけ取り直す（`src/server/projects/routes.ts`）。
- 権限モードの起動引数には、エージェント追加時に選べないモードも残す。そのモードで保存済みのエージェントが、起動も起動済みの端末との照合もできなくなるため（`src/server/providers/commands.ts`）。

## スキルの無効化

- スキルを無効にする起動引数は、Claude Code が `--disallowedTools Skill`、Codex が `-c skills.include_instructions=false`。どちらも固定の引数のため、起動済みの端末との照合にそのまま使える。Claude Code の `--disable-slash-commands` もスキル一覧を消せるが、TUI の `/clear`・`/resume` まで動かなくなるため使わない。`--disallowedTools Skill` は `Skill` ツールと一覧をモデルから外すだけで、人が打つ `/スキル名` は動く。Codex の設定は `### Available skills` の一覧を渡さないだけで、`$スキル名` を明示すれば動く。グローバル・プロジェクト・`.system`・プラグイン由来のスキルがすべて対象になる。Antigravity（1.6.1）は起動オプションや `--settings` でスキルを外せず、`.agents/skills.json` の `exclude` はワークツリー内のファイルを書き換える必要があるため対象外とする（`src/server/providers/commands.ts`）。
- グローバルのスキルだけを外す方法は、3つの CLI とも読み込み先を差し替えられず、スキルの走査と個別の指定が必要になるため採らない（#14）。
- スキルをオフにしても、スキルのファイルはディスクに残り、頼まれればモデルは探して読む。ファイルまで隠す方法（Claude Code の `Read` の拒否、mount namespace や bwrap で覆う、root で分ける）は、Bash で回避できるか、この環境の制約で動かないか、hwcx に sudo が必要になるため採らない。どの方法でも、sudo や docker の権限を持つエージェントには外せる。

## 自動圧縮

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
- 使われた本文は、Claude Code では `prompt_snapshot` の `attachment` 行に、Codex では developer の発言と `compacted` の `replacement_history` に残る。前後の文と区別するため、本文を `<hwcx-system-prompt>` で囲んで渡す。目印を変えると、それまでの会話がすべて古いと判定される（`src/server/providers/claude.ts`、`src/server/providers/codex.ts`）。
- Claude Code の圧縮直後は、次の発言まで `prompt_snapshot` が書かれない。次に使われるのは起動引数の本文なので、圧縮より前の記録は使わない（`src/server/providers/claude.ts`）。
- Antigravity（1.6.1）には相当する引数がないため、プラグインの `rules/AGENTS.md` に書く。起動中もルールを読み直すため、保存時に書き換えると次の発言でプロンプトキャッシュがすべて切れる。そのため起動時にだけ書き、古いかどうかはこのファイルの本文で判定する（`src/server/messaging/config.ts`）。
- Antigravity（1.6.1）は、ルールのファイルを約 24,000 バイトで切り捨てる。hwcx の指示と合わせても日本語の全文が収まるよう、本文の上限を 7,000 字にしている（`src/shared/system-prompt.ts`）。
- 実行環境の情報にバージョンを入れると、ツールを更新するたびに全エージェントが古いと判定される。そのため、めったに変わらない項目だけにする（`src/server/runtime/runtime.ts`）。
