# 入力欄の候補（#238）

- 会話の記録にあるスキルの一覧はモデルに渡した分だけで、手動専用のスキルやサブエージェントに渡さなかったスキルが欠け、新しい会話には一覧自体がない。そのため候補は CLI に直接問い合わせる（`src/server/conversation/slash-items.ts`）。
- Codex の `skills/list` は、起動直後はプラグインのスキルを返さない。読み込みが終わると届く `skills/changed` を待ってから1回だけ呼ぶ（`src/server/providers/codex-slash-items.ts`）。
- Claude Code は組み込みコマンドにだけ `builtin: true` を付ける。画面を開くものや内部用のものが混ざり、更新で増えるため、組み込みは GUI で使えるものだけを名前で選ぶ（`src/server/providers/claude-slash-items.ts`）。
- Antigravity は `session/new` のたびに空の会話を残し、`session/close` でも消えない。`agy conversations clean` でも `brain/` のフォルダーが残るため、1件の会話を作業先を変えながら `session/resume` で使い回す。同じ会話を同時に開かないよう、問い合わせは1本ずつ行う（`src/server/providers/agy-slash-items.ts`）。
- Antigravity の一覧には、返答ではなく使用量を表示する `/usage` も混ざるため、候補から外す（`src/server/providers/agy-slash-items.ts`）。
