# ブラウザと画面

## ブラウザ

- ブラウザは、HTTP/1.1 では同じサーバーに対して同時に6本までしか接続しない。この本数はタブをまたいで数えるため、会話と状態の更新を EventSource で受け取ると、2タブ開いただけで上限に達し、送信が待たされたままになる。そのため、常時接続で受け取る更新は、上限の対象外である WebSocket を使う（`src/client/update-stream.ts`、`src/server/update-stream.ts`）。
- WebSocket の接続を HTTP のエラーで拒否しても、ブラウザからはステータスコードが見えず、通信断と区別できない。そのため、ログイン切れなどでは接続を受け入れてから 1008 で閉じ、再接続させない（`src/server/update-stream.ts`）。
- iPhone では、スリープから復帰したとき、`filter: blur()` でアニメーションしていた文字がぼけたまま残ることがある。そのため、返答を順に表示する演出では `filter` を使わない（`src/client/projects/markdown.css`）。
- モーダルで開いた `<dialog>` の中では、フォーカスできない要素をクリックすると、`<dialog>` 自体にフォーカスが移る。`InfoHint` はフォーカスが外へ移ると閉じるため、パネルに `tabindex="-1"` を付け、クリックしたときにパネル自身がフォーカスを受けるようにする（`src/client/projects/info-hint.tsx`）。
- iPhone（Safari・Chrome とも WebKit）では、`provider: claude` のように「英字 + `:`」で始まる文字列をコピーすると URL としても扱われ、貼り付け先によっては空白や改行が `%20`・`%0A` にエスケープされる。そのため、モデル情報のポップアップでコピーする文字列は `provider = claude` のように `=` でつなぐ（`src/client/projects/model-info.tsx`）。
- iPhone（WebKit）では、IndexedDB から読み直した `File` を FormData で送ると本文が空になり、IndexedDB へ保存し直すと中身を読めなくなることがある。選んだ直後の `File` でも空になる報告があるため、復元した直後と送信の直前に、中身をメモリへ読み込んだ `File` に作り直す（`src/client/projects/drafts.ts`、`src/client/projects/history-store.ts`、WebKit の不具合 319985・235687）。
- iPhone はキーボードを出しても `position: fixed` の基準の高さを変えず、表示範囲だけを下へずらす。画面の中央に置いたダイアログは上にはみ出すため、`visualViewport` の位置と高さを基準に置く（`src/client/visible-area.ts`、`src/client/dialog.css`）。
- xterm.js は文字を canvas に描くため、スマホの長押しでは端末の文字を選択できない。そのため、表示中の画面の文字を `<pre>` に書き出して重ね、ブラウザ標準の選択でコピーできるようにする。端末側で折り返された行は改行せずにつなぐ（`src/client/projects/terminal.tsx`）。
- PC のスクロールバーは会話の表示幅を狭めるが、会話の外にある処理中の行には影響しない。経過時間の右端がコマンドの所要時間とずれないよう、両方に `scrollbar-gutter: stable` を指定し、処理中の行にはこれを効かせるために `overflow: hidden` も付ける（`src/client/projects/conversation.css`）。
- `.mpeg` は既定では `video/mpeg` として返り、`nosniff` も付くため、中身が MP3 でもブラウザによっては再生できない。そのため `audio/mpeg` で返す（`src/server/conversation/linked-files.ts`）。
- `<audio>` は `src` が変わると再生が止まる。ほかの作業先のファイル一覧を開いている間は `fileUrl` の結果が変わるため、返信のプレーヤーは最初の URL を使い続ける（`src/client/projects/file-links.tsx`）。
- サブメニューは、押したときの表示を `popovertarget` に任せる。`onClick` で開くと、押した時点でブラウザが「外側を押した」とみなしてサブメニューを閉じ、開き直すためちらつく（`src/client/projects/options-menu.tsx`）。
- サブメニューを横に出すのは、画面幅が 768px 以上のときだけにする。これより狭いと左右どちらにも入りきらないことがあり、カーソルの下に重なって別の項目を押してしまう（`src/client/projects/options-menu.tsx`）。
- Mermaid の図の文字幅は、ブラウザで測らず文字の種類から見積もる。Noto Sans JP は使う文字のファイルだけを後から読み込むため、表示した時点で測ると代わりのフォントの幅になり、読み込み後に文字が枠からはみ出すことがある（`src/client/mermaid/label.ts`）。
- 行のドラッグは、動き始めるまでポインターを捕まえず、`window` で動きと離した操作を見る。押した時点で捕まえると、クリックが中のリンクではなく行に届いてエージェントを開けず、行の上だけで見ると、素早く動かしたときに気づけない（`src/client/projects/drag-sort.tsx`）。
- 長押しでドラッグを始めても、すぐに指を離すとタップとして扱われ、行を押したことになる。そのため、押すと画面が開く行では、ドラッグ中の `touchend` の既定の動作も止める（`src/client/settings/sortable-row.tsx`）。
- iPhone（WebKit）では、本文の中に置いた画像の拡大表示を長押しすると、画像の保存メニューではなく文字の選択になることがある。そのため、拡大表示では選択を禁止する（`src/client/projects/image-preview.css`）。
- 会話の HTML 保存では、描画した会話を `createHTMLDocument` の文書へ複製してから加工する。表示中の文書のまま画像の参照先を変えると、読み込みの失敗で画像が代替文字に置き換わることがある。画像は1つの文字列にまとめると大きさの上限を超えることがあるため、`Blob` に分けて渡す（`src/client/projects/conversation-export.tsx`）。
- モーダルの `<dialog>` を開いている間は、`z-index` を上げても背面に隠れる。編集中のダイアログの上にも更新の知らせを出すため、`popover` で最前面に表示する（`src/client/core/update-notice.tsx`）。

## xterm.js

- xterm.js は既定で Ctrl+V を `^V` として端末に送り、ブラウザの貼り付けを止める。PC から貼り付けられるよう、Ctrl+V だけは xterm.js に処理させずブラウザに任せる（`src/client/projects/terminal.tsx`）。
- スマホから HTTP で IP アドレスを開くと安全なコンテキストにならず、`navigator.clipboard` が使えない。そのため TUI の貼り付けボタンは、OS の貼り付けメニューが使える入力欄を表示する（`src/client/projects/terminal.tsx`）。
- xterm.js 6.0.0 は指でのスクロールに対応していないため、指の動きを行数に換算してスクロールさせる。Claude Code と Codex は代替画面で動き、マウスのホイールを自分で処理するため、1行につき1回のホイール操作として送る。Antigravity は通常画面で動くため、xterm.js に残る履歴をスクロールする（`src/client/projects/terminal.tsx`）。

## 全画面のファイルプレビュー

- 「戻る」の操作で会話に戻れるよう、開くときに同じ URL の履歴を1つ積む。×ボタンなどで閉じたときは、その履歴をアプリ側から戻す（`src/client/projects/preview-panes.ts`、`src/client/projects/file-preview.tsx`）。
- ファイル一覧からファイルを開いたときや、一覧経由のプレビューを閉じた状態から開き直したときは、一覧に戻れるよう履歴を2段積む。何段目かは `history.state.filePreview` に持ち、×ボタンではその段数だけまとめて戻す（`src/client/projects/preview-panes.ts`、`src/client/projects/file-preview.tsx`）。
- `popstate` は、「戻る」だけでなく `#` のリンクを押したときにも発生する。会話の横に並べているときにそのたびに閉じると、エージェントを切り替えるたびに閉じてしまうため、全画面のときだけ閉じる（`src/client/projects/preview-panes.ts`）。
- 画面端からのスワイプで戻ると、ブラウザ側で遷移アニメーションが付くことがある。二重に動かないよう、`hasUAVisualTransition` が `false` と分かる場合以外は、戻る操作で閉じるアニメーションを付けない（`src/client/projects/preview-panes.ts`）。

## 設定・会話履歴の画面

- 「戻る」やリンクで離れると、確認を出す前に URL だけが先に変わる。「編集に戻る」では、戻る操作なら履歴を積み直し、リンクなら1つ戻して、URL を画面に合わせる（`src/client/projects/navigation-store.ts`、`src/client/settings/settings-page-store.ts`）。
- ログアウトすると再読み込みされるが、URL に設定画面が残っていると、ログイン直後に設定画面が開く。そのため、先に URL から外す（`src/client/auth/auth-store.ts`）。
- 画面の切り替えは View Transitions で動かす。切り替え前の画面を撮ってから描き直すため、`currentHash` は `location.hash` より少し遅れて変わる。行き先の比較には `destinationHash` を使う（`src/client/projects/navigation-store.ts`、`src/client/projects/page-transition.ts`）。
- 左上の矢印も内部では「戻る」を使うため、ブラウザが付けた動きかどうかを `hasUAVisualTransition` だけでは見分けられない。アプリから戻したときは印を付け、必ず動かす（`src/client/projects/navigation-store.ts`）。
- Signal の変更は、その場ではなくマイクロタスクで画面に反映される（`flushSync` でも待てない）。設定から戻るときにプロジェクト一覧のスクロール位置を直すのは、反映を待ってからにする（`src/client/projects/page-transition.ts`）。
- メニューから画面を開くと、閉じる途中のメニューが切り替え前の画面として撮られ、一緒に動いてしまう。切り替え中は、閉じたポップオーバーの transition を切る（`src/client/projects/page-transition.css`）。
- サイドバーのヘッダーは、一覧のスクロールバー分の余白を `::after` で取る。ヘッダー自体に `scrollbar-gutter` を付けるには `overflow: hidden` が必要で、ポートボタンのポップアップが切れる（`src/client/global.css`）。
- 会話の `.messages` は `overflow-anchor: none` にし、過去分の追加や画像の遅延表示によるずれを `visible-item.ts` で直す。Safari の対応に頼れず、ブラウザの補正も働くと二重にずれるため。
