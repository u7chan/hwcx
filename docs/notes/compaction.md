# コンテキスト圧縮

調査の記録は #16、実装で採った判定は #15 にある。

- 圧縮中も hc の状態は通常の発言と同じ working になるため、状態だけでは圧縮かどうかを見分けられない。GUI から送った `/compact` はサーバーのメモリで覚えておき、TUI から打たれたものは末尾の `/compact` の記録と working の組み合わせで判断する。CLI の記録に残らない中断は、hwcx を再起動すると戻せない（`src/server/conversation/compaction.ts`）。
- 圧縮が終わってから次の応答の使用量が記録されるまで、直前の値や端末タイトルに残った値は古い。最後の圧縮完了より後の使用量を確認できるまで、値を返さない（`src/server/providers/`）。
- Claude Code で圧縮を中断すると、約70ミリ秒後に `/compact` が入力欄へ戻る。残すと次の発言が圧縮の引数になるため、GUI から停止したときは入力欄を確かめて取り除く。成功直後にもう一度圧縮すると、区切りは増えず `Not enough messages to compact.` が記録されるため、失敗として扱う（`src/server/providers/claude.ts`、`src/server/terminal/messages.ts`）。
