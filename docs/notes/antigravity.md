# Antigravity（agy）

## 会話の特定・モデル・使用量

- agy 1.6.4 では「長め」の会話を環境変数なしで再開しても70万のままになる。「標準」に戻すため、両方で `AGY_CLI_AUTO_COMPACT_OVERRIDE` を指定する。
- `hc run` には端末ごとの環境変数を指定するオプションがないため、`env` 経由で起動する。hc は実行中の agy を認識するが、端末照合用の `argv` には `env` も残る（#140）。
- `transcript.jsonl` は長い本文やツール引数の途中を `<truncated N bytes>` に置き換える。会話履歴の表示では省略されない `transcript_full.jsonl`（ない場合は `transcript.jsonl`）を読み、一覧の集計では軽い `transcript.jsonl` を使う（`src/server/providers/agy.ts`）。
- 圧縮直後は端末タイトルに圧縮前の使用量が残る。transcript の `CHECKPOINT` が `DONE` になったら、次の `PLANNER_RESPONSE` に `input_tokens` が記録されるまで、会話画面と会話一覧の使用量を隠す。圧縮処理自体の入力トークン数は使わない（`src/server/providers/agy.ts`）。
- 端末タイトルの会話 ID は送信前に空のことがあり（agy 1.6.0）、モデル情報だけは空 ID でも使う。モデル名末尾のエフォート重複は省き、旧形式タイトルの起動済み端末はフッターから補う。
- Linux では、agy は進行中の会話の presence lock ファイルを開いたままにする。プロセスが開いているファイルから、進行中の会話 ID を特定する（`src/server/providers/agy.ts`）。
- `/new` は、最初の発言で transcript が作られる前に lock を取る。transcript がない lock も、進行中の会話として扱う（`src/server/providers/agy.ts`）。
- スキルの実行も `/new` などと同じ `slash_command` として `history.jsonl` に残る。読み飛ばすと、スキルで始めた会話が作業先と結び付かず、GUI に表示できない。会話を切り替えるコマンドだけを除き、題名は transcript の最初の発言から取る（`src/server/providers/agy.ts`）。
- `--dangerously-skip-permissions` は `--mode` と独立している。フルアクセスを指定した場合はフッターの実行モードより起動時の指定を優先して表示する。
- フッター右下の先頭の項目（`auto · Gemini 4 Hydrogen · low` の `auto`）は、`--mode` で指定する実行モード（accept-edits・auto・plan）を表す（`src/server/providers/model-info.ts`）。
- `agy models` には、Gemini 4 系と Helium のほかに Orchestrator（`gemini-pro-orchestrator…`）と Claude のモデルも並ぶ。選択肢には `gemini-` の後に数字が続くモデル、`gemini-helium`、Claude だけを出す（`src/server/providers/models.ts`）。
- Claude のモデル名は、画面と端末のタイトルでは `Claude Sonnet 5.5`、`agy models` の識別子では `claude-sonnet-5-5` と、版の区切りが異なる。Gemini と違って点をハイフンに変えてそろえる（`src/server/providers/agy.ts`）。
- 「自動」（`--mode auto`）は端末のサンドボックスを前提とし、AppArmor が非特権ユーザー名前空間を制限する環境では `sandbox unavailable` になる。そのため、エージェント追加時の選択肢に出さない（`src/shared/project.ts`）。
- 会話のタイトルは transcript に残らないため、`conversation_summaries.db` の `conversation_summaries.title` から読む。`preview` にはタイトルが付く前の最初の発言が入るため使わない（`src/server/providers/agy.ts`）。

## 送信・中断

- 作業中に送った発言は、ターンが終わるまで transcript に残らない。複数あれば改行でつないだ1件の発言になる（`src/server/conversation/queue.ts`）。
- 割り込み送信では、停止を確認し、同じ端末・会話が idle に戻ったときだけ Enter を押す。待機中の発言はまとめて入力欄に戻るため、本文を貼り直すと重複する（`src/server/terminal/messages.ts`）。
- 待機中の発言がある状態で中断すると発言が TUI の入力欄へ戻るため、次の送信とつながらないよう行数分の Ctrl+U と Backspace で消す。Esc 2連打は入力欄が空だと巻き戻しメニューを開いて次の送信を捨て、Ctrl+C 2回は CLI を終了させる（`src/server/terminal/messages.ts`）。
- ツールをキャンセルしてもターンの中断にはならない。そのため GUI から停止を確認した時刻を別ファイルに記録し、中断の表示に使う（`src/server/providers/agy.ts`）。

## ツール・シェル・画像

- `run_command` の引数は、JSON 文字列としてさらにエンコードされている。結果は ID を持たない `GENERIC` 行として、呼び出しと同じ順に続く（`src/server/providers/agy.ts`）。
- `run_command` の所要時間は結果本文の `Created At:` と `Completed At:` の差から求めるため秒単位になる。終了コードは行の `exit_code` が欠けることがあるため、本文の `Command exited with code N.` から読む（`src/server/providers/agy.ts`）。
- `!` で実行したコマンドは transcript に残らず、`history.jsonl` に `type: "shell"` の行としてコマンドと時刻だけが残る。会話の DB やログにも出力は残らず、取得できない。そのため出力の代わりに、TUI で確認するよう案内する（`src/server/providers/agy.ts`）。
- 貼り付けた文が `!` で始まっていても、シェルモードにはならず、通常の発言としてモデルに渡る。モデルが自分の判断で実行することがあるため、動いているように見える。`hc keys` では `!` を打てないため、GUI のシェルモードは Codex と Claude Code だけで使える（`src/shared/shell-command.ts`）。
- 生成画像はサブエージェント分を含め `brain/<会話の ID>/` 直下に保存され、親の transcript には `SYSTEM_MESSAGE` の本文としてパスが届く。行の種類を問わず直下を指すパスが最初に出た時点で生成とみなして次の返信に付け、作業用の `scratch/` は除外する（`src/server/providers/agy.ts`）。

## スキルと MCP

- `--add-dir` で渡したプラグインの MCP は、transcript では `hwcx_<登録名>` というサーバー名で残る。ほかの CLI と表示をそろえるため、先頭の `hwcx_` を外して読む（`src/server/providers/agy.ts`）。
- 使えるスキルと MCP は transcript に残らず、会話の DB の `gen_metadata` にあるプロンプト本文から読む。本文が残るのは新しい行だけで、後ろに会話の内容も続くため、最初の `</skills>` までを対象にする（`src/server/providers/agy.ts`）。
