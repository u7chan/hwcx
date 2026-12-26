# 通知

## Web Push と購読

- iPhone の Safari は、届いた Web Push を通知として表示しないと購読を取り消す。そのため、会話を表示中の端末への通知は Service Worker で捨てず、サーバーが送る前に止める（`src/server/notifications/notifier.ts`）。
- スマホは画面を消すと通信ごと止まり、「見るのをやめた」という知らせが届かないことがある。届かなくても通知が止まり続けないよう、表示中の知らせは定期的に送り直し、途切れたら見ていないとみなす（`src/client/settings/notifications-store.ts`、`src/server/notifications/notifier.ts`）。
- Service Worker は、更新しても古い版の画面がすべて閉じるまで待機する。通知を処理しない古い版が残ると、届いた通知を表示できず iPhone で購読が取り消されるため、`skipWaiting` ですぐに切り替える（`src/client/pwa/sw.js`）。
- iPhone では、通知の許可はタップの処理の中で求めないと表示されない。そのため、鍵の取得などの通信より先に `Notification.requestPermission` を呼ぶ（`src/client/settings/notifications-store.ts`）。
- Apple の配信サーバーは、署名に入れる連絡先が `https://localhost` などだと `BadJwtToken` で拒否する。`https://example.com` なら受け付けるため、利用者のメールアドレスやホスト名は入れない（`src/server/notifications/notifier.ts`）。
- 購読の `endpoint` は、知っていれば送信先として使える値なので、送信に失敗してもログに出さない（`src/server/notifications/notifier.ts`）。
- 通知する内容の選択は端末に保存し、購読を登録するたびにサーバーへ送る。サーバー側の購読は通知のオフやログアウトで消えるため、サーバーだけに持つと、オンに戻したときに選択が失われる（`src/client/settings/notifications-store.ts`）。
- 購読には、受け取る種別ではなく止める種別を保存する。種別の記録がない古い購読や、後から増えた種別の通知を、設定し直さなくても届けるため（`src/server/notifications/notifier.ts`）。

## 依頼・予約との連携

- 依頼に回答したエージェントの完了は、回答を受け取った依頼元が動き出すため通知しない。回答せずに終わると依頼元が動かず、誰も気づけなくなるため、依頼を受けたことではなく、作業を始めてから回答を送ったことで判定する（`src/server/notifications/notifier.ts`）。
- 依頼を送って回答を待つ完了を止めたときは、比較に使う作業前の PR を次の作業へ持ち越す。取り直すと、待つ前に更新した PR が変化なしとみなされ、「そのほかの完了」を止めた端末に最後の完了が届かない（`src/server/notifications/notifier.ts`）。
- 回答待ちは、未回答の依頼があるかだけでなく、その作業中に送ったかでも判定する。回答されないまま残った古い依頼があると、依頼元の完了がずっと通知されなくなる（`src/server/notifications/notifier.ts`）。
- 画面から依頼を送ると、依頼元には回答を待つよう伝える指示が後から届き、その完了が起きる。作業中に送った依頼だけを回答待ちとみなすと、この完了で持ち越した PR が消えるため、直前の待機中に送った依頼も含める（`src/server/notifications/notifier.ts`）。
- 予約した依頼は、完了から5秒以上たってから送られる。完了の時点では回答待ちと判定できず、予約があるだけで通知を止めると、PR ができなかったときや送れなかったときに誰も気づけないため、予約の結果が出るまで通知を保留する（`src/server/notifications/notifier.ts`、`src/server/messaging/delegation-reservations.ts`）。
- 通知と予約は別々に状態を読むため、短い作業では予約側が `working` を見ないまま完了に進む。予約の表示上の状態だけで保留を決めると送る前に通知されるため、完了した回数でも確かめ、回数を読めない間は保留を続ける（`src/server/messaging/delegation-reservations.ts`）。
- 予約した依頼を送れなかったときは、次の作業までに同じ依頼先へ依頼が届いた場合だけ作業前の PR を持ち越す。無条件や別の依頼先への依頼でも持ち越すと、次の無関係な完了が、変わっていない PR の更新として届く（`src/server/notifications/notifier.ts`）。
- 前の作業の終了時刻は done のときしか取れない。端末を起動し直した後の作業では、待機を最初に観測した時刻より前の依頼を未回答とみなさない。範囲を限らないと、以前の会話に残った依頼のせいで、無関係な完了が「依頼に回答せずに完了しました」になる（`src/server/notifications/notifier.ts`）。

## 監視とタイミング

- 入力待ちの間は `agentStatuses` が会話の題名を返さない。通知の見出しでエージェントを区別できるよう、直前の状態の題名を使う（`src/server/notifications/notifier.ts`）。
- 作業前の PR や待機の観測時刻は、監視を始め直すたびに捨てる。通知を受け取る端末がない間は監視が止まり、その間に終わった作業が分からないため、残すと次の無関係な完了に混ざる（`src/server/notifications/notifier.ts`）。
- 監視を止めても、実行中の状態の読み取りは止まらない。止めた監視の読み取り結果を使うと、再開後の端末に過去の完了を通知するため、読み取った後に監視が有効かを確かめる（`src/server/notifications/notifier.ts`）。
- 作業前の PR は、`PullRequests` のキャッシュを使わずに調べる。60秒残るキャッシュには直前の作業で作った PR が入っていないことがあり、次の完了を、変わっていない PR の更新と誤って通知するため（`src/server/notifications/notifier.ts`）。
- Claude Code の最後の返答は、hc の状態が done になってから約0.1秒遅れて会話の記録に入る。すぐに読むと、返答に書かれた PR の URL を見落とすため、0.5秒待ってから読む（`src/server/notifications/notifier.ts`）。
- 完了の通知は `gh` の確認を待つ間に、後から起きた入力待ちの通知に追い越されることがある。同じエージェントの通知は端末で置き換わるため、その端末により新しい通知を送っていたら、遅れた完了は送らない（`src/server/notifications/notifier.ts`）。
