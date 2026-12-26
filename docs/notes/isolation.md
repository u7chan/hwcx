# 隔離エージェント

- 作業先は、コンテナの中でも外側と同じパスにマウントする。パスが違うと、会話の記録の照合、ファイルの表示、差分がすべてずれる（`src/server/isolation/container.ts`、#102）。
- 見せるフォルダーは、直接マウントせずに複製を渡す。直接マウントすると、後から増えた作品が見え、`.env` や `node_modules` も名前を隠せない（`src/server/isolation/folders.ts`、#102）。
- `node_modules` を見せると、モノレポではワークスペースへのリンク名から、ほかの作品の名前が分かる（`src/server/isolation/folders.ts`、#102）。
- 長期トークンは `docker run -e` で渡さない。`docker inspect` と端末の起動引数に残るため、コンテナの中の起動処理が中継のソケットから受け取る（`isolation/launch.ts`、#102）。
- 中継がトークンを渡すのは、起動ごとに1回だけにする。何度も渡すと、登録し直した新しいトークンを、動作中のコンテナが受け取れる（`src/server/isolation/relays.ts`、#102）。
- `docker rm -f` の成否だけでは、前のコンテナが消えたか分からない。残っていると、同じ中継から新しいトークンを受け取れるため、一覧から消えたことを確かめてから渡す（`src/server/isolation/container.ts`、#102）。
- コンテナに書き込ませる HOME は、hwcx から変更しない。中でリンクに差し替えられると、外側の別の場所を書き換えたり消したりする。設定は読み取り専用の別フォルダーで渡し、コンテナの中で配置する（`isolation/launch.ts`、#102）。
- `git ls-files` は、フォルダーがリンクに置き換わった後も、記録済みのファイルを中にあるものとして返す。そのまま複製するとリンク先の外側のファイルを読むため、親フォルダーの実体を確かめる（`src/server/isolation/folders.ts`、#102）。
- 見せるフォルダーは、別のエージェントが編集中のこともある。確認の後で差し替えられても外側を読まないよう、開いたファイルの場所を `/proc/self/fd` で確かめ、開いたまま複製する（`src/server/isolation/folders.ts`、#102）。
- リンクは、最終的なリンク先も見せるファイルのときだけ、そのファイルを直接指すように作り直す。元のリンクの文字列には、隠した作品の名前が残ることがある（`src/server/isolation/folders.ts`、#102）。
- コンテナの中の PID は、hc が返す PID と一致しない。会話は、エージェント専用の `sessions/` にあるファイルを作業先だけで照合する。古いファイルが残ると前の会話と取り違えるため、起動のたびに消す（`src/server/providers/claude.ts`、`isolation/launch.ts`、#102）。
- `claude auth status` は、無効なトークンでもログイン済みと返す。登録時は、短いリクエストを実際に送って確かめる（`src/server/isolation/token-check.ts`、#87）。
- 新しい HOME で起動すると、初回設定が `platform.claude.com` に接続しようとして止まる。`.claude.json` に初回設定の完了を書いておく（`src/server/isolation/container.ts`、#87）。
- 中継のソケットは hwcx のプロセスが持つ。hwcx を再起動してもコンテナは動き続けるため、起動時に開き直さないと、動作中の隔離エージェントが通信できなくなる（`src/server/isolation/relays.ts`、#102）。
- ソケットはファイルではなくフォルダーごとマウントする。開き直すとファイルが別物になり、ファイルのマウントでは古いほうを指したままになる（`src/server/isolation/container.ts`、#102）。
- 外側の `~/.claude` は、書き込み可で共有しない。中から設定やフックを書き換えると、隔離されていない Claude Code がそれを実行する（`src/server/isolation/container.ts`、#87）。
- HWCX の MCP は渡さない。`request` で、隔離されていないエージェントに作業を頼めてしまう（`src/server/messaging/messages.ts`、#103）。
