# Bun

- Bun は、処理されない Promise の失敗が1つでもあるとプロセスごと終了し、開いているすべての会話が切れる。そのため、完了を待たずに始める処理は `runInBackground` を通すか、失敗を必ず受け止める（`src/server/background.ts`、`src/server/conversation/events.ts`）。
