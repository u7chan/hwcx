# 自己再起動

- `systemctl --user restart` は、hwcx と一緒に、hwcx が起動した再起動コマンドも止める。そのため hwcx が終了コードを受け取れるのは、再起動しなかったときだけになる。終了コードが 0 でも「再起動していない」と伝える（`src/server/self-restart/self-restart.ts`）。
- Pull の応答を返し終える前に再起動が始まると、画面では Pull が失敗したように見える。そのため、応答が届くだけの間を置いてからコマンドを起動する（`src/server/self-restart/self-restart.ts`）。
- Bun は通信のない接続を既定の10秒で切る。ビルドを含む再起動コマンドはそれより長くかかることがあるため、失敗を待つ要求だけは時間制限を外す（`src/server/app.tsx`）。
- 失敗を待つ要求は、hwcx の再起動でも、スマホのスリープなどの通信断でも切れる。画面からは区別できないため、つながるまで問い合わせ直す。再起動していれば新しいサーバーは失敗を持たないので、何も表示されない（`src/client/settings/self-restart-store.ts`）。
- Pull すると、再起動する前に HEAD が進む。問い合わせのたびに Git から読むと、古いサーバーが新しいコミットを返してしまうため、起動時に読んだ値を使い続ける（`src/server/self-restart/revision.ts`）。
- 画面が自動で再読み込みされるのは HEAD が変わったときだけなので、CLI だけを更新して再起動すると古いモデル一覧が残る。そのため、再起動の完了時に一覧を取り直す（`src/client/settings/self-restart-store.ts`）。
