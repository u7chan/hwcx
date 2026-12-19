# TODO

完了した項目は、ブロックごと削除する。

## `MessageForm` を分ける

- 場所：`src/client/projects/composer.tsx`
- 約340行の中に添付・下書き・シェルモード・ドラッグの処理が詰まっている。まず添付の処理を切り出す。
- 時期：入力欄に次の機能を足すとき。

## `projects-store.ts` を分ける

- 場所：`src/client/projects/projects-store.ts`
- プロジェクト一覧のほかに、画面遷移・状態監視・favicon・モデル一覧も入っている。役割ごとに store を分ける。
- 時期：このファイルに次の機能を足すとき。

## 添付付きの発言を返答前に停止したときの表示を確かめる

- 場所：`src/server/terminal/messages.ts` の `stopMessage`
- Claude Code では `<attached_files>` の行も入力欄に戻るはずだが、まだ試していない。戻る場合は、本文と添付を分けて返す。
