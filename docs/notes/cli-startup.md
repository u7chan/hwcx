# CLI の起動

## CLI の起動

- 再起動時は、終了する前に再開対象の会話 ID を確定させる。Codex の端末タイトルに出る ID は途中で切れることがあるため、app-server の一覧から完全な ID を引く。発言のない会話は CLI が保存しておらず再開できないため、ID を渡さずに起動する（`src/server/terminal/terminal.ts`）。
- 未起動になっても直前の会話を表示・再開できるよう、エージェントごとに最後に観測した完全な会話 ID を `agent-sessions.json` に保存する。Antigravity を保存済みの会話で起動するときは、ロックを取る前に `/new` を送らないよう、初期の会話を作らない（`src/server/projects/sessions.ts`、`src/server/projects/startup.ts`）。
- ホスト起動直後は `hc` の起動が hwcx より遅れることがあるため、起動時の端末一覧取得は失敗時に数回リトライする（`src/server/projects/startup.ts`）。
- 起動してから会話を特定できるまで、Codex は2秒ほど、Claude Code は1秒弱かかる。この間を確認待ちと区別するため、端末の起動から5秒間は「起動中」として扱う（`src/server/terminal/terminal.ts`）。
- フォルダーの信頼確認が出ている間、Claude Code と Antigravity の状態は blocked になるが、Codex の状態は空のままで、hc のイベントも出ない。そのため5秒後に状態を読み直し、会話が見つからなければ TUI での確認を案内する（`src/server/conversation/events.ts`）。
- Codex と Claude Code は、信頼済みリポジトリから作ったワークツリーでは信頼確認を出さない。Antigravity はワークツリーごとに確認するため、HWCX でワークツリーを作った直後の起動に限り、`--settings` の `trustedWorkspaces` に作成先だけを渡す。設定ファイルには保存されない（`src/server/terminal/messages.ts`）。
- 未信頼のフォルダーで起動すると、3つの CLI はどれも会話 ID がないまま信頼確認を表示する。Claude Code だけは初期選択が `No, exit` のため、GUI の「信頼する」では承認の項目が選ばれたことを画面で確かめてから Enter を送る。確認の文言は信頼後も画面の履歴に残るため、画面の末尾20行だけで判定する。Claude Code の文言は `folder` と `repository` の2通りあり、`repository` のときはワークツリーで起動しても元のリポジトリ全体が信頼されるため、GUI には元のリポジトリのパスを出す。Antigravity は信頼後も会話 ID がないままなので、idle になってから `/new` を送る（`src/server/terminal/trust.ts`、`src/server/terminal/messages.ts`）。

## スキルの無効化

- スキルを無効にする起動引数は、Claude Code が `--disallowedTools Skill`、Codex が `-c skills.include_instructions=false`。どちらも固定の引数のため、起動済みの端末との照合にそのまま使える。Claude Code の `--disable-slash-commands` もスキル一覧を消せるが、TUI の `/clear`・`/resume` まで動かなくなるため使わない。`--disallowedTools Skill` は `Skill` ツールと一覧をモデルから外すだけで、人が打つ `/スキル名` は動く。Codex の設定は `### Available skills` の一覧を渡さないだけで、`$スキル名` を明示すれば動く。グローバル・プロジェクト・`.system`・プラグイン由来のスキルがすべて対象になる。Antigravity（1.6.1）は起動オプションや `--settings` でスキルを外せず、`.agents/skills.json` の `exclude` はワークツリー内のファイルを書き換える必要があるため対象外とする（`src/server/providers/commands.ts`）。
- グローバルのスキルだけを外す方法は、3つの CLI とも読み込み先を差し替えられず、スキルの走査と個別の指定が必要になるため採らない（#14）。
- スキルをオフにしても、スキルのファイルはディスクに残り、頼まれればモデルは探して読む。ファイルまで隠す方法（Claude Code の `Read` の拒否、mount namespace や bwrap で覆う、root で分ける）は、Bash で回避できるか、この環境の制約で動かないか、hwcx に sudo が必要になるため採らない。どの方法でも、sudo や docker の権限を持つエージェントには外せる。
