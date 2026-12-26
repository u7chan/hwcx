# 隔離エージェント（中継とログ）

設計・実測の記録は #102・#103 を参照。

## 認証と通信の中継

- 認証は `docker run -e` で渡さない。`docker inspect` と端末の起動引数に残るため、コンテナの中の起動処理が中継のソケットから受け取る（`isolation/launch.ts`）。
- 中継が認証を渡すのは、起動ごとに1回だけにする。何度も渡すと、登録し直した新しい認証を、動作中のコンテナが受け取れる（`src/server/isolation/relays.ts`）。
- 中継のソケットは hwcx のプロセスが持つ。hwcx を再起動してもコンテナは動き続けるため、起動時に開き直さないと、動作中の隔離エージェントが通信できなくなる（`src/server/isolation/relays.ts`）。
- Google のサーバーは、許可した接続先につないだまま、`Host` を変えるだけでほかのサービスの応答も返す。中継は TLS の中身を見られず防げないため、承諾の画面で伝える（`src/server/isolation/relay.ts`、`src/client/settings/isolation.tsx`）。
- コンテナの中では `NO_PROXY` に `127.0.0.1` を入れる。ないと、Claude Code は `HTTPS_PROXY` を `http://127.0.0.1` への接続にも使い、MCP の要求が別の形で中継に届いて拒否される（`isolation/launch.ts`）。

## 接続先の記録

- 接続先の記録は、`isolated/<ID>/` の外に置く。中に置くと、エージェントを終了したときに一緒に消え、後から確かめられない（`src/server/isolation/access-log.ts`）。
- 接続先の名前はコンテナが自由に決められる。件数を絞らずに残したり、接続のたびに書き込んだりすると、中から記録を際限なく増やせる（`src/server/isolation/access-log.ts`）。
- 接続先の記録係は、中継が動いている間と、未保存の増分がある間だけメモリに残す。早く手放すと、記録を読めない間に既知の接続先を見分けられず、残し続けると、期限を過ぎた接続先がメモリに残る（`src/server/isolation/access-log.ts`）。
- 接続先の記録は、未保存の増分だけを、エージェントごとに保存できるまでメモリに残し、今のファイルに足して保存する。合計で上書きしたり、中継と一緒に捨てたりすると、読み取りに失敗したときや、停止後に接続が遅れて届いたときに、記録が消える（`src/server/isolation/access-log.ts`）。
- 記録の期限は、ファイルの更新時刻ではなく、中に書いた最後の接続の時刻で決める。更新時刻は、接続がなくても名前の保存などで新しくなる（`src/server/isolation/access-log.ts`）。
- 記録を開けない、書けないときも、CLI の通信は止めない。止めると、容量不足などで動作中のエージェントがすべて応答しなくなる（`src/server/isolation/access-log.ts`）。

## MCP ツール中継と生成物

- 隔離されていないエージェントに `request` で作業を頼めてしまうため、HWCX の MCP は渡さない。別の名前で登録されていることもあるため、名前ではなく、接続したときに相手が名乗る名前で見分ける（`src/server/isolation/tool-relay.ts`）。
- MCP のツールは、CLI の要求をそのまま転送せず、hwcx が MCP サーバーとして答える。転送すると、選んでいないツールや、記録に残らないリソースの読み取りも通る（`src/server/isolation/tool-relay.ts`）。
- ツールは、入力を記録できてから実行する。先に実行すると、記録に失敗したときに、課金や外部への送信を後から確かめられない（`src/server/isolation/tool-relay.ts`）。
- ツールの記録は追記だけにし、改行は行の前に付ける。後ろに付けると、書き込みが途中で切れたときに、次の記録もつながって読めなくなる（`src/server/isolation/tool-log.ts`）。
- ツールの返事は、すぐに SSE で始めて、待つ間もコメントを送り続ける。黙って待つと、時間のかかる画像の生成などで、結果が届く前に接続が切れる（`src/server/isolation/tool-relay.ts`）。
- 生成物を、hwcx からコンテンツのフォルダーに書かない。コンテナの中でリンクに差し替えられると、外側の別の場所を書き換える（`src/server/isolation/generated-files.ts`）。
- 生成物を保存するときに、置き場のフォルダーを作り直さない。隔離エージェントの終了後に結果が届くと、消したフォルダーが復活して残り続ける（`src/server/isolation/generated-files.ts`）。
- 選んだ MCP は、名前と URL の両方が今の登録と一致するときだけ使う。名前だけで照合すると、同じ名前で登録し直した別の MCP に入力が送られる（`src/shared/isolation.ts`）。
