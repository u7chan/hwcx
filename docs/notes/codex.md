# Codex

## 会話・モデル・圧縮

- 手動圧縮は `thread/turns/list` に `contextCompaction` だけのターンとして残るため開始時刻で `/compact` 発言を補い、通常ターン内の圧縮には補わない（`src/server/providers/codex.ts`）。
- 圧縮処理中は `compacted` の後にも `token_count` が出るため、`ContextCompaction` の `item_completed` でも使用量をリセットする（`src/server/providers/codex.ts`）。
- モデルとエフォートは app-server の `thread/list` が返す `model` と `reasoningEffort` を使う。未保存の会話では起動設定を使い、不足分はフッターから補う。保存済みの設定は、端末で変更してから次の送信まで古い場合があるため、「設定を変更」ではフッターの値を優先する。
- 同じ会話を2つの Codex で開くと出る「This conversation is open in another app」では hc が idle でも `/resume` が効かないため、履歴から別の会話を選んだときはロック画面の端末だけを、選んだ会話 ID の `codex resume <ID>` で起動し直す。再開時は更新確認で止まらないよう `check_for_update_on_startup=false` を渡す（`src/server/terminal/messages.ts`、`src/server/providers/commands.ts`）。
- 別に起動した app-server からは、CLI で進行中のターンが「中断」と報告されることがある。端末が作業中なら、最後のターンを進行中として扱う（`src/server/providers/codex.ts`）。
- `/new` 直後のスレッドは、最初の発言があるまで保存されない。スレッドが見つからなければ、空の履歴として扱う（`src/server/providers/codex.ts`）。
- `codex debug models` は、`gpt-6.3-astra` のように「バージョン-系統」の ID を持つモデルを新しい順（`priority` 順）に返す。同じ系統の旧バージョンも並ぶため、選択肢には系統ごとに最初の1件だけを出す。表示名には `GPT-6.1 Terra` のようにスペース区切りのものが混ざるため、ハイフンにそろえる（`src/server/providers/models.ts`）。
- 作業中に送った発言は、同じターンの2件目以降の `userMessage` になる（`src/server/providers/codex.ts`）。
- `state_5.sqlite` の `threads.name` や `session_index.jsonl` の `thread_name` は最初の発言がそのまま、または短縮されて表示されるおそれがあるため、既定名を置き換える要約には使わない（`src/server/providers/providers.ts`、#90）。

## 権限・ツール・画像

- ステータス行の項目は設定で並べ替えられ、1つだけのこともある。入力欄との間には空行が入るため、最後の空行より下だけを読む。権限モードは位置ではなく、`Ask for approval`・`Approve for me`・`Full Access`・`Read Only` などの表示名との一致で読み取る。会話の題名も同じ名前になりうるため、異なる候補が並ぶときは読み取れない扱いにする（`src/server/providers/model-info.ts`）。
- 「自動」（`--approve-for-me`）は、AppArmor が非特権ユーザー名前空間を制限する環境ではサンドボックスを起動できない。通常のコマンドまで審査に回って止まりやすいため、エージェント追加時の選択肢に出さない（`src/shared/project.ts`）。
- 同じ環境では、「手動」（`workspace-write`）と「読み取り専用」（`read-only`）もサンドボックスを起動できない。選択肢には残しているが、コマンドの実行も作業フォルダー内の編集も承認なしではできない（codex-cli 0.179.0 の `codex exec` で確認、#25）。
- 実行中の MCP ツールは、終わるまで app-server の履歴に出ない。記録ファイルには開始時に行が残るが、ツールを呼ぶ JavaScript の文字列でサーバー名や引数を確実に取り出せないため、開始は表示しない（`src/server/providers/codex.ts`）。
- シェルコマンドは `/bin/bash -lc '…'` のようにログインシェルでラップされた形で記録される。`commandActions` は分割のされ方が一定しないため使わず、`-lc` に渡された引数のクォートを外して表示する（`src/server/providers/codex.ts`）。
- 生成した画像は `~/.codex/generated_images/<会話の ID>/` に保存され、パスは返信の本文ではなく `imageGeneration` の `savedPath` に入る。画像は同じターンの次の返信に付け、返信がまだなければ画像だけを表示する（`src/server/providers/codex.ts`）。
- 保存先の取り損ねで作り直した使われない画像も `imageGeneration` に残るため、返信に画像パスがあればそのパスだけを表示する。ソースコードの話題を誤認しないよう、Markdown 画像以外のファイル名のみの記述と相対パスは画像を生成した返信だけを対象にする（`src/server/conversation/mentioned-files.ts`）。

## スキルと MCP

- 使える MCP は、developer メッセージの `<tools>` に名前空間として載る。全件は `Deferred tool namespaces:` のときだけで、会話の途中では `Added` や `Removed` で始まる差分が届くため、最後の1件だけを読むと元の一覧が消える（`src/server/providers/codex.ts`）。
- スキルのパスは `r0/…` のように、同じ本文の `Skill roots` で定義した略称で始まる。展開しないと保存場所が分からない（`src/server/providers/codex.ts`）。
- プロジェクトの `.codex/config.toml` は、作業先から `.git` のあるフォルダーまでの分だけが読まれる。その外まで調べると、ユーザー設定の MCP をプロジェクトのものと誤る（`src/server/providers/capability-sources.ts`）。
- MCP の名前空間では、設定の名前の `-` が `_` に置き換わる。そのまま比べると、設定した MCP と一致しない（`src/server/providers/codex.ts`）。
