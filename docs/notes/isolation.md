# 隔離エージェント（コンテナとファイル）

設計・実測の記録は #87・#102 を参照。

## コンテナとマウント

- 作業先は、コンテナの中でも外側と同じパスにマウントする。パスが違うと、会話の記録の照合、ファイルの表示、差分がすべてずれる（`src/server/isolation/container.ts`）。
- エージェントが名前を決める場合もルートは読み取り専用に保つ。書き込み用のバインドマウントは元のディレクトリを指し続けるので、実体と表示側のマウント先の両方を移動しないと、実際の成果物とコンテナ内のパスが一致しなくなる（`src/server/isolation/output-folder.ts`）。
- `docker rm -f` の成否だけでは、前のコンテナが消えたか分からない。残っていると、同じ中継から新しい認証を受け取れるため、一覧から消えたことを確かめてから渡す（`src/server/isolation/container.ts`）。
- ソケットはファイルではなくフォルダーごとマウントする。開き直すとファイルが別物になり、ファイルのマウントでは古いほうを指したままになる（`src/server/isolation/container.ts`）。

## ブラウザー（playwright-cli）

- ブラウザーは設定ファイルの `browserName` で指定する。環境変数 `PLAYWRIGHT_MCP_BROWSER=chromium` では、入れていない Chrome for Testing を探して起動に失敗する（`isolation/Dockerfile`）。
- 出力先は `/tmp` にする。既定では実行したフォルダーに書き込むが、作業先のルートは読み取り専用で、成果物のフォルダーではログが混ざる（`isolation/Dockerfile`）。
- `--with-deps` が入れる `fonts-wqy-zenhei` は消す。残すと、日本語が中国語の字形で表示されることがある（`isolation/Dockerfile`）。
- ブラウザーをオフにするときは、フォルダーを覆うだけでは足りない。Antigravity に許可している `www.googleapis.com` は公開ストレージも配信しているため、Chrome の本体を取得して HOME から実行できる（`isolation/limit-programs.py`）。
- 実行の制限には Landlock を使う。Docker の `local` ボリュームに `o=bind,noexec` を指定しても、`noexec` は付かない（`isolation/limit-programs.py`）。
- Landlock が見るのは直接の実行だけで、動的リンカーや memfd から読み込んだコードは拒否しない（`isolation/limit-programs.py`）。
- 制限をかける Python は `-I -S` で起動する。ないと、前回の実行で HOME に置かれた `usercustomize.py` や `.pth` が制限より先に動き、制限の及ばないプロセスを残せる（`src/server/isolation/browser.ts`）。
- Codex の履歴を読むコンテナにも、同じ制限をかける。隔離エージェントが書き換えた設定のフックや MCP から、ブラウザーを起動できる（`src/server/isolation/codex-program.ts`）。

## 見せるフォルダーの複製

- 見せるフォルダーは、直接マウントせずに複製を渡す。直接マウントすると、後から増えたコンテンツが見え、`.env` や `node_modules` も名前を隠せない（`src/server/isolation/folders.ts`）。
- `node_modules` を見せると、モノレポではワークスペースへのリンク名から、ほかのコンテンツの名前が分かる（`src/server/isolation/folders.ts`）。
- `git ls-files` は、フォルダーがリンクに置き換わった後も、記録済みのファイルを中にあるものとして返す。そのまま複製するとリンク先の外側のファイルを読むため、親フォルダーの実体を確かめる（`src/server/isolation/folders.ts`）。
- 見せるフォルダーは、別のエージェントが編集中のこともある。確認の後で差し替えられても外側を読まないよう、開いたファイルの場所を `/proc/self/fd` で確かめ、開いたまま複製する（`src/server/isolation/real-file.ts`）。
- リンクは、最終的なリンク先も見せるファイルのときだけ、そのファイルを直接指すように作り直す。元のリンクの文字列には、隠したコンテンツの名前が残ることがある（`src/server/isolation/folders.ts`）。

## 隔離用の HOME

- コンテナに書き込ませる HOME は、hwcx から変更しない。中でリンクに差し替えられると、外側の別の場所を書き換えたり消したりする。設定は読み取り専用の別フォルダーで渡し、コンテナの中で配置する（`isolation/launch.ts`）。
- コンテナの中で設定や認証を配置するときも、親フォルダーがリンクなら作り直す。前回の実行中に編集先へのリンクに変わっていると、たどった先のコンテンツの中に認証を書き込む（`isolation/home-folder.ts`）。
- 隔離エージェントの HOME は、開いたファイルが HOME の中にあると確かめてから読む。リンクに差し替えられると、普段の会話やほかのファイルを、隔離エージェントのものとして表示する（`src/server/isolation/home-files.ts`）。
- 隔離用の HOME かどうかは、パスの最も外側にある hwcx が作った部分だけで決める。中のファイル名で判定が変わると、確かめない読み方に切り替わる（`src/server/isolation/home-files.ts`）。
- 外側の `~/.claude` は、書き込み可で共有しない。中から設定やフックを書き換えると、隔離されていない Claude Code がそれを実行する。`~/.gemini` も同じ（`src/server/isolation/claude-cli.ts`、`src/server/isolation/agy-cli.ts`）。
