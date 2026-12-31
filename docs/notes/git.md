# Git

- `git status` はインデックスを更新するためにロックを取ることがあり、エージェントの Git 操作と競合する。そのため、ファイル一覧やワークツリー整理の一覧では `--no-optional-locks` を付ける（`src/server/conversation/workspace-tree.ts`、`src/server/projects/repositories.ts`）。
- `git diff` は `@@` の行に直前の見出しや関数名を添えるが、80バイトで切り詰めるため日本語が途中で壊れ、文字コードを判定できなくなる。そのため、差分を返すときにこの部分を取り除く（`src/server/conversation/workspace-tree.ts`）。
- `.env` などを誤って表示しないよう、未登録の隠しフォルダー（`.github/` と `.claude/` を除く）と認証情報らしい名前のファイルは、中身を返さない（`src/server/conversation/workspace-tree.ts`、`src/server/conversation/linked-files.ts`）。
- ワークツリー間でリモート追跡ブランチを共有するため、Fetch はリポジトリ単位で実行する。Pull は作業ファイルも更新するため、選択したワークツリーでのみ実行する。
- ワークツリー削除後の Fetch は裏で走るため、続けて作るワークツリーがマージ前の `origin/<デフォルトブランチ>` から始まることがある。そのため、作成時は実行中の Git 操作を待ってから Fetch し直す（`src/server/projects/sync.ts`）。
- `git fetch --all` は、`remote.origin.skipFetchAll` が有効だと origin を取得しなくても成功し、ほかのリモートだけが失敗しても失敗になる。そのため、ワークツリーの作成時は origin の対象ブランチだけを指定して取得する（`src/server/projects/sync.ts`）。
- 登録プロジェクトが多くても負荷が集中しないよう、自動の状態取得はクライアントから同時に2件まで、サーバーの `git fetch` は全体で同時に4件までに絞る。ブラウザの同時接続数（HTTP/1.1 では同じホストに6本）を Git の取得で埋めると、ほかの API が待たされるため、クライアント側でも絞る（`src/client/projects/git-store.ts`、`src/server/projects/sync.ts`）。
- `git for-each-ref` の `%(upstream:track)` はロケールによって表記が変わる。`LC_ALL=C` を指定して `ahead`、`behind`、`[gone]` を読み取る。
- 作業ブランチが `origin/<デフォルトブランチ>` を上流にしたまま作られると、リモートへプッシュしていないのにデフォルトブランチとの差分が `↑` / `↓` として表示される。フォークではローカルのデフォルトブランチが別のリモートを追跡することもあるため、作業ブランチの上流がその追跡先か `origin/<デフォルトブランチ>` なら同期状態を省く（`src/server/projects/sync.ts`）。
- マージ済みブランチの判定は、ローカルのデフォルトブランチに加えて `origin/<デフォルトブランチ>` も対象にする。ローカルが Pull 前のときやメインの作業先が別ブランチを開いているときは `git branch -d` が失敗するため、あらかじめ祖先判定でマージ済みを確認したブランチに限って `git branch -D` で削除する（`src/server/projects/cleanup.ts`）。
- スカッシュマージしたブランチのコミットは `main` の履歴に入らず、祖先判定では未マージになる。そのため、ブランチの変更を1つにまとめたコミットを `git commit-tree` で作り、同じ内容の変更がマージ先にあるかを `git cherry` で調べる。日時と作成者を固定しないと、画面を開くたびに Git のオブジェクトが増える（`src/server/projects/cleanup.ts`）。
- 作成元から一度もコミットしていないブランチも祖先判定ではマージ済みになるため、ブランチの reflog の最新の記録が `branch: Created from ...` のままなら「コミットなし」として区別する。作成後に `origin/main` が進んでも見分けられる。reflog が無効なときは区別せずマージ済みとして扱う（`src/server/projects/cleanup.ts`）。
- `gh pr list --head` はブランチ名だけで絞り込み、フォークからの同名ブランチも返す。別人のプルリクエストを出さないよう、`isCrossRepository` のものは除く（`src/server/conversation/pull-request.ts`）。
- エージェントは、ローカルと違う名前でブランチをプッシュすることがある。プルリクエストはプッシュ先の名前に属するため、上流のブランチ名を先に調べる。`origin/main` を上流にしたままのブランチもあるので、デフォルトブランチは候補から除く（`src/server/conversation/pull-request.ts`）。
- `git worktree remove --force` は、確認画面を開いたあとに増えた変更も黙って消す。そのため、画面で見せた変更の指紋（インデックス・状態・サイズ・ctime）を受け取り、エージェントの終了前と終了後の両方で一致を確かめてから実行する（`src/server/projects/close-agent.ts`）。
- `git worktree remove` は、削除中に開発サーバーなどがファイルを作ると「Directory not empty」で失敗するが、Git の登録は消える。再実行もできなくなるため、失敗しても登録が消えていれば削除済みとして扱う（`src/server/projects/close-agent.ts`）。
- サブモジュールや未追跡の Git リポジトリは、親の `git status` では1項目にまとまり、中の変更が増えても指紋が変わらない。そのため、これらを含むワークツリーは変更を破棄して削除できないようにする（`src/server/projects/repositories.ts`）。
