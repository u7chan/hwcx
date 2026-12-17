# TODO

完了した項目は、ブロックごと削除する。

## `parseClaudeHistory` を分ける

- 場所：`src/server/providers/claude.ts`
- 約140行の1つのループで発言・シェル・スラッシュコマンド・通知・ツール結果を処理しており、判定の順番を変えると壊れる。行の種類ごとに関数に分ける。
- 時期：Claude Code の記録の読み取りを次に変えるとき。

## `MessageForm` を分ける

- 場所：`src/client/projects/composer.tsx`
- 約340行の中に添付・下書き・シェルモード・ドラッグの処理が詰まっている。まず添付の処理を切り出す。
- 時期：入力欄に次の機能を足すとき。

## `projects-store.ts` を分ける

- 場所：`src/client/projects/projects-store.ts`
- プロジェクト一覧のほかに、画面遷移・状態監視・favicon・モデル一覧も入っている。役割ごとに store を分ける。
- 時期：このファイルに次の機能を足すとき。

## 切り替えスイッチの見た目をまとめる

- 場所：`src/client/mode-switch.css`（2つ）、`src/client/settings/settings.css`、`src/client/projects/conversation.css`
- 背面の帯の配置・色・影の指定が重複している。共通部分を1か所にまとめる。
- 時期：スイッチの見た目を次に変えるとき。

## 添付付きの発言を返答前に停止したときの表示を確かめる

- 場所：`src/server/terminal/messages.ts` の `stopMessage`
- Claude Code では `<attached_files>` の行も入力欄に戻るはずだが、まだ試していない。戻る場合は、本文と添付を分けて返す。
