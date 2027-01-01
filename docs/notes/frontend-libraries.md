# Hono と Prism

## Hono（hono/jsx/dom）

- 並べ替えるリストの項目には `memo` を使わない。再描画を省いた項目には並べ替え前の「次の要素」が残り、後でその項目だけが更新されると、誤った位置に移動してしまう（`src/client/projects/projects.tsx`）。
- 後ろに兄弟要素が続くコンポーネントは、1つの要素で囲んで返す。複数の要素を返すと、そのコンポーネントだけが更新されたときに要素が入れ直され、開いているダイアログが最前面から外れたり（`src/client/usage/usage.tsx`）、ホバーの背景がちらついたりする（`src/client/projects/file-tree.tsx`）。
- 会話の `History` は複数の要素を返すため、`.messages` の中では最後に置く。後ろに兄弟要素があると、更新のたびに全メッセージが入れ直され、表示済みの返答の演出が再生し直される（`src/client/projects/conversation.tsx`）。
- `useEffect` は `requestAnimationFrame` で遅延実行されるため、裏タブなどで表示直後に消えたコンポーネントでは消えた後に動いてクリーンアップも走らず、タイマーで画面に戻ってしまう。そのため経過時間は個別タイマーを持たず、共有 Signal を読んで表示する（`src/client/projects/elapsed.tsx`）。
- エージェントの切り替え時は、状態を切り替える `effect` より先に新しい `FilePreview` が描画されることがある。表示中の作業先と一致しているかを `previewMatchesWorkspace` で確認し、`useSideBySideWhenWide` の遅延実行時にも現在の開閉状態と接続を確かめる（`src/client/projects/file-preview-store.ts`、`src/client/projects/preview-panes.ts`）。
- `signal()` は、コンポーネントの描画中に呼ぶとそのコンポーネント専用の状態になり、外から値を変えても画面が更新されない。コマンドの出力のように外で共有する Signal は、描画の前に作る（`src/client/projects/history-store.ts`）。
- 会話を切り替えたときのスクロール位置の復元は `useEffect` で行う。`useLayoutEffect` の時点では、履歴と同時に表示する入力欄のレイアウトがまだ決まっておらず、会話の表示領域が一時的に高くなる。そのため、下端に近い位置を復元すると、実際の高さに合わずに下へ丸められる（`src/client/projects/conversation.tsx`）。
- ユーザーメッセージの初回の高さは、`useLayoutEffect` からマイクロタスクに移して測る。`useLayoutEffect` 内では要素がまだ文書に接続されていないことがあり、`ResizeObserver` の通知まで待つとスクロール位置の復元後にボタンが増えて自動追従が外れる（`src/client/projects/message-item.tsx`）。

## Prism

- 言語ごとのファイルは、グローバル変数の `Prism` に文法を登録する。そのため、`prism-global.ts` を言語のファイルより先に読み込む。ほかの言語を土台にする文法は、読み込む順番も影響する（`src/client/projects/prism.ts`）。
- `Prism.tokenize` だけでは、JSX の本文がコードとして扱われ、PHP も解析できない。`before-tokenize` と `after-tokenize` のフックも実行する（`src/client/projects/syntax.ts`）。
- YAML の標準文法は、`http://x/#y` の `#y` をコメントとして扱い、`|` による複数行文字列を空行で打ち切る。この2つは自前のパターンに差し替える（`src/client/projects/prism.ts`）。
- 差分は、まとまりごとに変更前と変更後を別々に解析する。複数行のコメントや文字列の途中から始まるまとまりでは、色分けがずれることがある（`src/client/projects/diff.ts`）。
