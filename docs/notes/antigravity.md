# Antigravity（agy）

## 会話の特定・モデル・使用量

- `transcript.jsonl` は長い本文やツール引数の途中を `<truncated N bytes>` に置き換える。会話履歴の表示では省略されない `transcript_full.jsonl`（ない場合は `transcript.jsonl`）を読み、一覧の集計では軽い `transcript.jsonl` を使う（`src/server/providers/agy.ts`）。
- 圧縮直後は端末タイトルに圧縮前の使用量が残る。transcript の `CHECKPOINT` が `DONE` になったら、次の `PLANNER_RESPONSE` に `input_tokens` が記録されるまで、会話画面と会話一覧の使用量を隠す。圧縮処理自体の入力トークン数は使わない（`src/server/providers/agy.ts`）。
- 端末タイトルにコンテキスト使用量とモデル名、エフォートを出す。agy 1.6.0 では送信前の会話 ID が空の場合があり、モデル情報だけは空の ID でも使う。モデル名の末尾にエフォートが付く場合はバッジとの重複を避ける。旧形式のタイトルで起動済みの端末ではフッターから読み取る。
- Linux では、agy は進行中の会話の presence lock ファイルを開いたままにする。プロセスが開いているファイルから、進行中の会話 ID を特定する（`src/server/providers/agy.ts`）。
- `/new` は、最初の発言で transcript が作られる前に lock を取る。transcript がない lock も、進行中の会話として扱う（`src/server/providers/agy.ts`）。
- `--dangerously-skip-permissions` は `--mode` と独立している。フルアクセスを指定した場合はフッターの実行モードより起動時の指定を優先して表示する。
- フッター右下の先頭の項目（`auto · Gemini 4 Hydrogen · low` の `auto`）は、`--mode` で指定する実行モード（accept-edits・auto・plan）を表す（`src/server/providers/model-info.ts`）。
- `agy models` には、Gemini 4 系と Helium のほかに Orchestrator（`gemini-pro-orchestrator…`）と Claude のモデルも並ぶ。選択肢には `gemini-` の後に数字が続くモデルと `gemini-helium` だけを出す（`src/server/providers/models.ts`）。
- 「自動」（`--mode auto`）は端末のサンドボックスを前提とし、AppArmor が非特権ユーザー名前空間を制限する環境では `sandbox unavailable` になる。そのため、エージェント追加時の選択肢に出さない（`src/shared/project.ts`）。
- 会話のタイトルは transcript に残らないため、`conversation_summaries.db` の `conversation_summaries.title` から読む。`preview` にはタイトルが付く前の最初の発言が入るため使わない（`src/server/providers/agy.ts`）。

## 送信・中断

- 作業中に送った発言は、ターンが終わるまで transcript に残らない。複数あれば改行でつないだ1件の発言になる（`src/server/conversation/queue.ts`）。
- 割り込み送信では、停止を確認し、同じ端末・会話が idle に戻ったときだけ Enter を押す。待機中の発言はまとめて入力欄に戻るため、本文を貼り直すと重複する（`src/server/terminal/messages.ts`）。
- 待機中の発言があるときに中断すると、発言は送信されずに TUI の入力欄へ戻る。残しておくと次の送信内容とつながるため、行数分の Ctrl+U と Backspace で消す。Esc の2連打でも消えるが、入力欄が空だと巻き戻しメニューが開き、次の送信が捨てられる。Ctrl+C は2回で CLI が終了する（`src/server/terminal/messages.ts`）。
- ツールをキャンセルしてもターンの中断にはならない。そのため GUI から停止を確認した時刻を別ファイルに記録し、中断の表示に使う（`src/server/providers/agy.ts`）。

## ツール・シェル・画像

- `run_command` の引数は、JSON 文字列としてさらにエンコードされている。結果は ID を持たない `GENERIC` 行として、呼び出しと同じ順に続く（`src/server/providers/agy.ts`）。
- `run_command` の結果の本文は、`Created At:` と `Completed At:` の行で始まる。所要時間はこの差から求めるため、秒単位になる。終了コードは続く `Command exited with code N.` の行から読む。行の `exit_code` は欠けることがあるため使わない（`src/server/providers/agy.ts`）。
- `!` で実行したコマンドは transcript に残らず、`history.jsonl` に `type: "shell"` の行としてコマンドと時刻だけが残る。会話の DB やログにも出力は残らず、取得できない。そのため出力の代わりに、TUI で確認するよう案内する（`src/server/providers/agy.ts`）。
- 貼り付けた文が `!` で始まっていても、シェルモードにはならず、通常の発言としてモデルに渡る。モデルが自分の判断で実行することがあるため、動いているように見える。`hc keys` では `!` を打てないため、GUI のシェルモードは Codex と Claude Code だけで使える（`src/shared/shell-command.ts`）。
- 生成した画像は `brain/<会話の ID>/` の直下に保存される。サブエージェントが作った画像も親の会話のフォルダーに入り、親の transcript には `SYSTEM_MESSAGE` の本文としてパスが届く。そのため行の種類を問わず、自分の会話のフォルダー直下を指す画像のパスが最初に出た時点で生成されたとみなし、次の返信に付ける。作業用の画像が入る `scratch/` は対象にしない（`src/server/providers/agy.ts`）。

## スキルと MCP

- `--add-dir` で渡したプラグインの MCP は、transcript では `hwcx_<登録名>` というサーバー名で残る。ほかの CLI と表示をそろえるため、先頭の `hwcx_` を外して読む（`src/server/providers/agy.ts`）。
- 使えるスキルと MCP は transcript に残らず、会話の DB の `gen_metadata` にあるプロンプト本文から読む。本文が残るのは新しい行だけで、後ろに会話の内容も続くため、最初の `</skills>` までを対象にする（`src/server/providers/agy.ts`）。
