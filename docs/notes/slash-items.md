# 入力欄の候補（#238）

- 会話の記録にあるスキルの一覧はモデルに渡した分だけで、手動専用のスキルやサブエージェントに渡さなかったスキルが欠け、新しい会話には一覧自体がない。そのため候補は CLI に直接問い合わせる（`src/server/conversation/slash-items.ts`）。
- Codex の `skills/list` は、起動直後はプラグインのスキルを返さない。読み込みが終わると届く `skills/changed` を待ってから1回だけ呼ぶ（`src/server/providers/codex-slash-items.ts`）。
- Claude Code は組み込みコマンドにだけ `builtin: true` を付ける。画面を開くものや内部用のものが混ざり、更新で増えるため、組み込みは GUI で使えるものだけを名前で選ぶ（`src/server/providers/claude-slash-items.ts`）。
- Antigravity は `session/new` のたびに空の会話を残し、`session/close` でも消えない。`agy conversations clean` でも `brain/` のフォルダーが残るため、1件の会話を作業先を変えながら `session/resume` で使い回す。同じ会話を同時に開かないよう、問い合わせは1本ずつ行う（`src/server/providers/agy-slash-items.ts`）。
- Antigravity の一覧には、返答ではなく使用量を表示する `/usage` も混ざるため、候補から外す（`src/server/providers/agy-slash-items.ts`）。
- Android のキーボードは英字の入力も変換中（`isComposing`）として扱うことがあり、変換中に候補を隠すと英字を打っても出ない。そのため変換中も候補は出し、Enter や矢印だけを候補の操作に使わない（`src/client/projects/slash-menu.tsx`）。
- 入力欄の `select` は、範囲選択だけでなく `setSelectionRange` でカーソルを動かしたときにも発生しうる。候補の確定直後に開き直さないよう、範囲選択のときだけ候補を閉じる（`src/client/projects/composer.tsx`）。
- Antigravity の一覧は名前と説明だけで、最初から付いているものを見分ける印がない。そのため名前で選んで「ビルトイン」に分ける。CLI の更新で増えた分は、足すまで「スキル」に入る（`src/server/providers/agy-slash-items.ts`）。
- スキルをオフにしたエージェントでは候補からスキルを外す。Codex の一覧は「ビルトイン」に分ける標準のものも含めてすべてスキルなので、問い合わせ自体を省く。Claude Code は自作のコマンドとスキルを見分ける印を返さないため、自作のコマンドも一緒に外れる（`src/server/conversation/slash-items.ts`）。
- iPhone はキーボードを閉じると入力欄のフォーカスも外れ、ほかの場所を押したときの `blur` と区別できない。そのためタッチ端末では `blur` で候補を閉じず、候補の外を押したときに閉じる（`src/client/projects/slash-menu.tsx`、`src/client/projects/composer.tsx`）。
