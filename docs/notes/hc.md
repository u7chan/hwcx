# hc（herdr-core）

- `terminal.send` の送信条件に指定できるのは idle と working だけ。確認待ち（blocked）の端末への送信は、force を付けない限り hc が拒否する（`src/server/terminal/messages.ts`）。
- 起動直後で画面の出力が落ち着かない端末への送信は、状態が idle でも、hc が約5秒待ってから `unavailable` で拒否する。入力前に拒否したことはエラーの `hint` が `nothing was typed` で始まることでしか分からず、ほかの失敗まで再試行すると二重に送るおそれがあるため、この場合だけを再試行の対象にする（`src/server/terminal/messages.ts`）。
- 作業中の端末にも `terminal.send` で送れる。送った内容を待ち行列に入れるか、進行中のターンに渡すかは CLI が決める（`src/server/terminal/messages.ts`）。
- スラッシュコマンドはモデルのターンを始めないため、hc の応答は5秒待たないと返らない。そこで `/clear` や `/resume` では、端末の会話が実際に切り替わったことで送信完了とみなす。返答が終わった直後（done）の端末では、hc の応答が切り替わりより先に返るため、切り替わるまで最長約5秒確かめる（`src/server/terminal/messages.ts`）。
- `terminal.send` は、人が端末を操作すると、操作が約3秒止まるまで送信を待つ。xterm.js が出すフォーカス通知（`ESC[I`・`ESC[O`）も操作とみなされるため、TUI から GUI に戻った直後の送信が遅れる。そのため、この通知は端末に送らない（`src/client/projects/terminal.tsx`）。TUI の入力欄に書きかけの文があるときは最長60秒待ち、その文につなげて送る。
- `/` で始まる文の扱いは CLI ごとに違う。Codex は、パス以外の `/…` を知らないコマンドとみなして送信せず、入力欄に残す。残った文は次の送信とつながる。先頭に空白があれば文章として受け取るため、コマンドの形でない文には空白を足して送る。ただし、Claude Code と Antigravity は空白を足した ` /new` もコマンドとして実行する。そのため、コマンドかどうかは先頭の空白を無視して判定する（`src/shared/slash-command.ts`、`src/server/conversation/routes.ts`）。
- 知らないコマンドを受け取っても、hc の応答は成功になる。Codex は文を入力欄に残すため、画面のエラー文と入力欄の両方で判定し、Ctrl+C を1回送って消す。入力欄が空のときの Ctrl+C は終了の操作になるため、文が残っていることを確かめてから送る。Claude Code は文を捨て、会話の記録に `Unknown command: /…` という `system` 行を残す。この行は hc の応答より0.1〜0.2秒遅れて書かれるため、0.5秒待ってから読む（`src/server/terminal/messages.ts`）。
- 端末の画面からは、権限モードと、プラグインや起動設定で得られないモデル情報を読み取るために CLI のフッター行だけを解析する。端末の行をそのままクライアントに渡してはならない（`src/server/providers/model-info.ts`）。
- 権限モードを shift+tab で切り替えても、hc のイベントは出ない。GUI の表示は、端末の状態・ターン・タイトルが次に変わったときか、会話画面を開き直したときに更新される（`src/server/conversation/events.ts`）。
- ツールの実行が始まっても終わっても、hc のイベントは出ない。途中の内容も見せるため、会話を開いていて作業中の間だけ、イベントを待たずに履歴を読み直す（`src/server/conversation/events.ts`）。
- `hc run` は、hwcx ではなく hc のサーバー側の PATH でコマンドを探す。hwcx の PATH で調べると、導入済みの CLI を未導入と誤判定しうる。また、`hc run` の `spawn_failed` は作業フォルダーがないときにも返るため、CLI の有無は `hc exec` で調べる（`src/server/terminal/installation.ts`）。
- `hc` コマンドがないときは端末の有無を確かめられない。この状態で作ったエージェントも片付けられるよう、端末はないものとして終了とワークツリーの削除を通す。端末の起動後に `hc` だけが PATH から外れた場合は、動いている端末が残る（`src/server/terminal/terminal.ts`）。
- `hc get` の `status_ms` は、状態（working・done など）が最後に変わった時刻を表し、作業内容の表示（`status.msg`）が変わっても更新されない。画面を閉じている間の変化も反映されるため、一覧の経過時間と終わった時刻にはこの値を使い、hwcx 側では記録しない。なお、`status_ms` は `hc ls` には含まれない（`src/server/terminal/terminal.ts`）。
- 端末名は `hwcx-<エージェント ID>` で、`hc` のサーバーは hwcx のコピー（プレビュー用に別の場所から起動したものなど）とも共有される。コピーが同じエージェントを起動すると、`--plugin-dir` や MCP のトークンが違う端末が同じ名前で残る。接続や送信では起動引数が一致しない端末を拒否するが、終了は名前だけで判断して閉じる（`src/server/terminal/terminal.ts`）。
- `hc ls` には端末のプロセス ID が含まれず、`hc get` の `pid` で取る。プレビュー用ポートを待ち受けるプロセスは、親をたどってこの PID に行き着けば、そのエージェントが起動したものとみなす。`nohup`・`setsid` で切り離したものや、親のシェルが先に終わったものは、親が systemd に付け替えられてたどれない。その場合は、hc が子孫にも引き継ぐ環境変数 `HC_TERMINAL_ID` で端末を特定する。このアドレスは hc の再起動後に使い回されうるため、端末の作成より前に起動していたプロセスは対象にしない（`src/server/ports/ports.ts`）。
- 待ち受けているプロセスは `ss -ltnpH` で取る。root 以外で実行すると、自分のユーザーのプロセスだけにプロセス名と PID が付く。止めるときは、プロセスグループに hwcx 自身とその祖先、エージェントの端末とその祖先のどれも含まれなければグループごと止め、含まれればそのプロセスと子孫だけを止める。Bun で起動した子プロセスは親と同じグループに入るため、グループごと止めると親まで止まる（`src/server/ports/ports.ts`）。
