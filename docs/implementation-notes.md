# 実装メモ

コードの名前だけでは伝わらない、外部 CLI や hc の挙動に依存する事情をまとめます。

## ブラウザ

- ブラウザは、HTTP/1.1 では同じサーバーに対して同時に6本までしか接続しない。この本数はタブをまたいで数えるため、会話と状態の更新を EventSource で受け取ると、2タブ開いただけで上限に達し、送信が待たされたままになる。そのため、常時接続で受け取る更新は、上限の対象外である WebSocket を使う（`src/client/update-stream.ts`、`src/server/update-stream.ts`）。
- WebSocket の接続を HTTP のエラーで拒否しても、ブラウザからはステータスコードが見えず、通信断と区別できない。そのため、ログイン切れなどでは接続を受け入れてから 1008 で閉じ、再接続させない（`src/server/update-stream.ts`）。
- iPhone では、スリープから復帰したとき、`filter: blur()` でアニメーションしていた文字がぼけたまま残ることがある。そのため、返答を順に表示する演出では `filter` を使わない（`src/client/projects/markdown.css`）。
- スマホでは、タップ時に `:hover` が一瞬当たったり残ったりしてちらついて見える。そのため、ホバーの見た目はマウスで操作する端末だけに付ける。
- スマホでは、タップした後のボタンやリンクにフォーカスリングが残る。そのため、タッチ操作の端末ではリングをまとめて消す（`src/client/global.css` の `(hover: none)`）。
- `overflow: hidden` を指定した要素の中では、外側に描いたフォーカスリングが切れる。そのため、`outline-offset` に負の値を指定して内側に描く。
- モーダルで開いた `<dialog>` の中では、フォーカスできない要素をクリックすると、`<dialog>` 自体にフォーカスが移る。`InfoHint` はフォーカスが外へ移ると閉じるため、パネルに `tabindex="-1"` を付け、クリックしたときにパネル自身がフォーカスを受けるようにする（`src/client/projects/info-hint.tsx`）。
- iPhone（Safari・Chrome とも WebKit）では、`provider: claude` のように「英字 + `:`」で始まる文字列をコピーすると URL としても扱われ、貼り付け先によっては空白や改行が `%20`・`%0A` にエスケープされる。そのため、モデル情報のポップアップでコピーする文字列は `provider = claude` のように `=` でつなぐ（`src/client/projects/composer.tsx`）。
- xterm.js は文字を canvas に描くため、スマホの長押しでは端末の文字を選択できない。そのため、表示中の画面の文字を `<pre>` に書き出して重ね、ブラウザ標準の選択でコピーできるようにする。端末側で折り返された行は改行せずにつなぐ（`src/client/projects/terminal.tsx`）。

## hc（herdr-core）

- `hc connect` のフレームは、channel（u32 LE）、kind（u8）、payload の長さ（u32 LE）、payload の順に並ぶ（`src/server/terminal/websocket.ts`）。
- `terminal.send` の送信条件に指定できるのは idle と working だけ。確認待ち（blocked）の端末への送信は、force を付けない限り hc が拒否する（`src/server/terminal/messages.ts`）。
- 作業中の端末にも `terminal.send` で送れる。送った内容を待ち行列に入れるか、進行中のターンに渡すかは CLI が決める（`src/server/terminal/messages.ts`）。
- スラッシュコマンドはモデルのターンを始めないため、hc の応答は5秒待たないと返らない。そこで `/clear` や `/resume` では、端末の会話が実際に切り替わったかどうかで送信完了を判断する。Codex は hc の応答より先に端末タイトルの変化を検知した時点で完了とし、Antigravity の初回の `/new` は hc の応答の待ち時間を200ミリ秒に制限し、それ以外は hc の応答後に切り替えを確かめる。返答が終わった直後（done）の端末では、hc の応答が切り替わりより先に約0.25秒で返るため、切り替わるまで最長約5秒間、繰り返し確かめる（`src/server/terminal/messages.ts`）。
- `terminal.send` は、人が端末を操作すると、操作が約3秒止まるまで送信を待つ。xterm.js が出すフォーカス通知（`ESC[I`・`ESC[O`）も操作とみなされるため、TUI から GUI に戻った直後の送信が遅れる。そのため、この通知は端末に送らない（`src/client/projects/terminal.tsx`）。TUI の入力欄に書きかけの文があるときは最長60秒待ち、その文につなげて送る。
- `/` で始まる文の扱いは CLI ごとに違う。Codex は、パス以外の `/…` を知らないコマンドとみなして送信せず、入力欄に残す。残った文は次の送信とつながる。先頭に空白があれば文章として受け取るため、コマンドの形でない文には空白を足して送る。ただし、Claude Code と Antigravity は空白を足した ` /new` もコマンドとして実行する。そのため、コマンドかどうかは先頭の空白を無視して判定する（`src/shared/slash-command.ts`、`src/server/conversation/routes.ts`）。
- 知らないコマンドを受け取っても、hc の応答は成功になる。Codex は文を入力欄に残すため、画面のエラー文と入力欄の両方で判定し、Ctrl+C を1回送って消す。入力欄が空のときの Ctrl+C は終了の操作になるため、文が残っていることを確かめてから送る。Claude Code は文を捨て、会話の記録に `Unknown command: /…` という `system` 行を残す。この行は hc の応答より0.1〜0.2秒遅れて書かれるため、0.5秒待ってから読む（`src/server/terminal/messages.ts`）。
- 端末の画面からは、権限モードと、プラグインや起動設定で得られないモデル情報を読み取るために CLI のフッター行だけを解析する。端末の行をそのままクライアントに渡してはならない（`src/server/providers/model-info.ts`）。
- 権限モードを shift+tab で切り替えても、hc のイベントは出ない。GUI の表示は、端末の状態・ターン・タイトルが次に変わったときか、会話画面を開き直したときに更新される（`src/server/conversation/events.ts`）。
- `hc run` は、hwcx ではなく hc のサーバー側の PATH でコマンドを探す。hwcx の PATH で調べると、導入済みの CLI を未導入と誤判定しうる。また、`hc run` の `spawn_failed` は作業フォルダーがないときにも返るため、CLI の有無は `hc exec` で調べる（`src/server/terminal/installation.ts`）。
- `hc` コマンドがないときは端末の有無を確かめられない。この状態で作ったエージェントも片付けられるよう、端末はないものとして終了とワークツリーの削除を通す。端末の起動後に `hc` だけが PATH から外れた場合は、動いている端末が残る（`src/server/terminal/terminal.ts`）。
- `hc get` の `status_ms` は、状態（working・done など）が最後に変わった時刻を表し、作業内容の表示（`status.msg`）が変わっても更新されない。画面を閉じている間の変化も反映されるため、一覧の経過時間と終わった時刻にはこの値を使い、hwcx 側では記録しない。なお、`status_ms` は `hc ls` には含まれない（`src/server/terminal/terminal.ts`）。
- 端末名は `hwcx-<エージェント ID>` で、`hc` のサーバーは hwcx のコピー（プレビュー用に別の場所から起動したものなど）とも共有される。コピーが同じエージェントを起動すると、`--plugin-dir` や MCP のトークンが違う端末が同じ名前で残る。接続や送信では起動引数が一致しない端末を拒否するが、終了は名前だけで判断して閉じる（`src/server/terminal/terminal.ts`）。
- `hc ls` には端末のプロセス ID が含まれず、`hc get` の `pid` で取る。プレビュー用ポートを待ち受けるプロセスは、親をたどってこの PID に行き着いたエージェントが起動したものとみなす。Claude Code がバックグラウンドで起動したサーバーは、`claude` の子プロセスで、プロセスグループは自分専用になる。`nohup` や `setsid` で切り離したものや、Claude Code が `&` で起動して親のシェルが先に終わったものは、親が systemd に付け替えられて端末までたどれない。その場合は、hc が端末内のプロセスに渡し、子孫にも引き継がれる環境変数 `HC_TERMINAL_ID`（端末のアドレス）で端末を特定する。アドレスは hc の再起動後に使い回されうるため、その端末の作成より前に起動していたプロセスは対象にしない。プロセスの起動時刻は `ps` の秒単位の経過時間から求めるため、1秒の誤差を許す。どちらでも分からないもの（エージェントの終了後に残ったもの、hwcx の外で起動したもの）は、作業フォルダーでワークツリーを判断する（`src/server/ports/ports.ts`）。
- 待ち受けているプロセスは `ss -ltnpH` で取る。root 以外で実行すると、自分のユーザーのプロセスだけにプロセス名と PID が付く。止めるときは、プロセスグループに hwcx 自身とその祖先、エージェントの端末とその祖先のどれも含まれなければグループごと止め、含まれればそのプロセスと子孫だけを止める。Bun で起動した子プロセスは親と同じグループに入るため、グループごと止めると親まで止まる（`src/server/ports/ports.ts`）。

## CLI の起動

- 再起動時は、終了する前に再開対象の会話 ID を確定させる。Codex の端末タイトルに出る ID は途中で切れることがあるため、app-server の一覧から完全な ID を引く。発言のない会話は CLI が保存しておらず再開できないため、ID を渡さずに起動する（`src/server/terminal/terminal.ts`）。
- 未起動になっても直前の会話履歴を表示・再開できるよう、エージェントごとに最後に観測した完全な会話 ID を `agent-sessions.json` に保存する。Codex の短縮 ID は保存済みの ID と前方一致しないときだけ app-server で解決し、発言のない新しい会話へ移ったら記録を消す。Antigravity を保存済みの会話で起動するときは、ロック取得前に `/new` を送らないよう初期会話作成を行わない（`src/server/projects/sessions.ts`、`src/server/projects/startup.ts`）。
- ホスト起動直後は `hc` の起動が hwcx より遅れることがあるため、起動時の端末一覧取得は失敗時に数回リトライする（`src/server/projects/startup.ts`）。
- 起動してから会話を特定できるまで、Codex は2秒ほど、Claude Code は1秒弱かかる。この間を確認待ちと区別するため、端末の起動から5秒間は「起動中」として扱う（`src/server/terminal/terminal.ts`）。
- フォルダーの信頼確認が出ている間、Claude Code と Antigravity の状態は blocked になるが、Codex の状態は空のままで、hc のイベントも出ない。そのため5秒後に状態を読み直し、会話が見つからなければ TUI での確認を案内する（`src/server/conversation/events.ts`）。
- Codex と Claude Code は、信頼済みリポジトリから作ったワークツリーでは信頼確認を出さない。Antigravity はワークツリーごとに確認するため、HWCX でワークツリーを作った直後の起動に限り、`--settings` の `trustedWorkspaces` に作成先だけを渡す。設定ファイルには保存されない。新規作成時は、起動した端末が idle かつ会話 ID がないときだけ `/new` を1回送る。blocked なら送らず、GUI から TUI での確認を案内する（`src/server/terminal/messages.ts`）。
- 未信頼のフォルダーで起動すると、3つの CLI はどれも会話 ID がないまま信頼確認を表示する。Claude Code だけは初期選択が `No, exit` のため、GUI の「信頼する」では承認の項目が選ばれたことを画面で確かめてから Enter を送る。確認の文言は信頼後も画面の履歴に残るため、画面の末尾20行だけで判定する。Antigravity は信頼後も会話 ID がないままなので、idle になってから `/new` を送る（`src/server/terminal/trust.ts`、`src/server/terminal/messages.ts`）。

- スキルを無効にする起動引数は、Claude Code が `--disallowedTools Skill`、Codex が `-c skills.include_instructions=false`。どちらも固定の引数のため、起動済みの端末との照合にそのまま使える。Claude Code の `--disable-slash-commands` もスキル一覧を消せるが、TUI の `/clear`・`/resume` まで動かなくなるため使わない。`--disallowedTools Skill` は `Skill` ツールと一覧をモデルから外すだけで、人が打つ `/スキル名` は動く。Codex の設定は `### Available skills` の一覧を渡さないだけで、`$スキル名` を明示すれば動く。グローバル・プロジェクト・`.system`・プラグイン由来のスキルがすべて対象になる。Antigravity（1.6.1）は起動オプションや `--settings` でスキルを外せず、`.agents/skills.json` の `exclude` はワークツリー内のファイルを書き換える必要があるため対象外とする（`src/server/providers/commands.ts`）。
- グローバルのスキルだけを外す方法は、3つの CLI とも読み込み先を差し替えられず、スキルの走査と個別の指定が必要になるため採らない（#14）。
- スキルをオフにしても、スキルのファイルはディスクに残る。人がスキルの一覧や利用を頼むと、モデルは `find` で探し、`SKILL.md` を `Read` で読んで手順に従う。ファイルまで読めなくする方法は採らない。Claude Code の `Read(...)` の拒否ルールは Bash の `cat` を止められない。mount namespace を分けて tmpfs で覆う方法は、一般ユーザーでは Ubuntu の AppArmor による user namespace の制限で `unshare` の `uid_map` 書き込みが拒否され、bwrap は Sysbox のコンテナ内で `/` の remount に失敗する。root で分ければ動くが、hwcx が sudo を使ってエージェントを起動することになるため採らない。どの方法でも、エージェントが sudo や docker グループの権限を持つ限り、`umount` や `docker run -v` で外せるため厳密には隠せない。

## Codex

- 手動圧縮は `thread/turns/list` に `contextCompaction` だけのターンとして残るため、開始時刻を使って `/compact` の発言を補う。通常のターン内での圧縮には発言を補わない。圧縮処理中に `compacted` の後にも `token_count` が出るため、`ContextCompaction` の `item_completed` でも使用量をリセットする（`src/server/providers/codex.ts`）。
- モデルとエフォートは app-server の `thread/list` が返す `model` と `reasoningEffort` を使う。未保存の会話では起動設定を使い、不足分はフッターから補う。保存済みの設定は、端末で変更してから次の送信まで古い場合がある。
- 同じ会話を2つの Codex で開くと、片方に「This conversation is open in another app」と表示される。hc の状態は idle でも、この画面では `/resume` が効かない。履歴から別の会話を選んだときは、ロック画面の端末だけを `codex resume <ID>` で起動し直す。再開時は更新確認で止まらないよう `check_for_update_on_startup=false` を起動引数で渡す（`src/server/terminal/messages.ts`、`src/server/providers/commands.ts`）。
- 別に起動した app-server からは、CLI で進行中のターンが「中断」と報告されることがある。端末が作業中なら、最後のターンを進行中として扱う（`src/server/providers/codex.ts`）。
- `/new` 直後のスレッドは、最初の発言があるまで保存されない。スレッドが見つからなければ、空の履歴として扱う（`src/server/providers/codex.ts`）。
- `codex debug models` は、`gpt-6.3-astra` のように「バージョン-系統」の ID を持つモデルを新しい順（`priority` 順）に返す。同じ系統の旧バージョンも並ぶため、選択肢には系統ごとに最初の1件だけを出す。表示名には `GPT-6.1 Terra` のようにスペース区切りのものが混ざるため、ハイフンにそろえる（`src/server/providers/models.ts`）。
- ステータス行の項目は設定で並べ替えられる。権限モードは位置ではなく、`Ask for approval`・`Approve for me`・`Full Access`・`Read Only` などの表示名との一致で読み取る（`src/server/providers/model-info.ts`）。
- 作業中に送った発言は、同じターンの2件目以降の `userMessage` になる（`src/server/providers/codex.ts`）。
- シェルコマンドは `/bin/bash -lc '…'` のようにログインシェルでラップされた形で記録される。`commandActions` は分割のされ方が一定しないため使わず、`-lc` に渡された引数のクォートを外して表示する（`src/server/providers/codex.ts`）。
- 生成した画像は `~/.codex/generated_images/<会話の ID>/` に保存され、パスは返信の本文ではなく `imageGeneration` の `savedPath` に入る。画像は同じターンの次の返信に付け、返信がまだなければ画像だけを表示する（`src/server/providers/codex.ts`）。
- 保存先を受け取り損ねると、同じターンで画像を作り直すことがある。使われなかった画像も `imageGeneration` に残り、記録からは見分けられない。そのため返信に画像のパスがあれば、生成した画像の代わりにそのパスの画像だけを表示する。ファイル名のみの記述や相対パスは、ソースコードの話題でも出てくるため、画像を生成した返信に限って対象とする（`src/server/conversation/mentioned-files.ts`）。

## Claude Code

- 手動圧縮の完了時に、開始時刻が付いた `/compact` が `compact_boundary` の後に記録される。開始時刻が区切り以前なら、会話には発言を先に表示する（`src/server/providers/claude.ts`）。
- プラグインディレクトリの引数は、既存の端末と照合するため `src/server` から見た相対表記のまま渡す。表記を変えると、起動済みの端末を同じエージェントの端末と判定できなくなる（`src/server/providers/commands.ts`）。
- Claude Code のモデルは `session.start` で取得し、メインの `turn.step` ごとにリクエストのモデルとエフォートで更新する。初回送信までは GUI の起動設定で補い、送信後にエフォートが省略された場合は表示しない。コンテキスト使用量とは更新のタイミングが異なるため、同じディレクトリの `<sessionId>.model.json` に保存する。
- `/clear`・`/resume`・`/branch` で会話が新しいセッション ID に切り替わっても `session.start` は発火しない。そのため `session.load` の `next` が新しい ID を返した後に、モデルとコンテキスト使用量を保存し直す（`claude-mod/hooks/register.mjs`）。
- ステータスラインの `used_percentage` は、v2.1.336 からモデルの上限ではなく自動圧縮ウィンドウ（100万トークンのモデルでは標準で40万）に対する割合になった。hwcx の割合はモデルの上限に対する値のため、両者は一致しない。実際に圧縮が始まる目安は、`$.session.usage` に `breakdown` を渡したときだけ `autoCompactThreshold` で得られる。自動圧縮がオフのときは値がない（`claude-mod/hooks/register.mjs`）。
- プロンプトキャッシュの期限は、会話の記録から求める。`api-request` 行（`querySource` が `repl_main_thread`）の `timestamp` を要求の送信時刻とし、`id` と応答の `requestRef` で対応づける。応答はブロックごとに複数行へ分かれ、どの行にも同じ `usage` が入るため、要求ごとに1回だけ数える。書き込みがすべて `ephemeral_1h_input_tokens` の応答では送信時刻の1時間後を期限とし、5分の書き込みを含む応答では期限を出さない。読み込みだけの応答は、どのキャッシュに当たったか区別できないため、同じモデル・エフォートで追跡中の期限内に送った場合だけ延長する。圧縮（`compact_boundary`）と、`/model`・`/effort` の出力（`Set model to`・`Set effort level to`）でキャッシュは切れる（`src/server/providers/claude-cache.ts`）。
- 権限モードはモデル行のすぐ下に `⏸ manual mode on` や `⏵⏵ auto mode on (shift+tab to cycle)` の形で表示される。manual のときもこの行は出る（`src/server/providers/model-info.ts`）。
- `!` で実行したコマンドは、`<bash-input>` と、続く `<bash-stdout>`・`<bash-stderr>` で囲まれたユーザー発言として記録される（`src/server/providers/claude.ts`）。
- Bash ツールの記録には所要時間がない。呼び出し（`tool_use`）の行と結果（`tool_result`）の行の `timestamp` の差を所要時間とするため、権限の確認待ちも含まれる。1つの応答で複数のツールを呼ぶと、呼び出しの行は生成された順に書かれ、実行は応答の生成が終わってから始まる。そのため、すぐ終わるコマンドでも1秒以上と測られることがある（`src/server/providers/claude.ts`）。
- Bash ツールの結果には終了コードの項目もない。失敗（`is_error`）のときだけ、本文の先頭に `Exit code N` が入る。`grep` の一致なしのように、Claude Code が失敗とみなさない終了コードは `toolUseResult.returnCodeInterpretation`（`No matches found` など）に解釈だけが残り、`is_error` にならず、終了コードも取れない（`src/server/providers/claude.ts`）。
- スラッシュコマンドは、`<command-name>`・`<command-message>`・`<command-args>` を並べたユーザー発言として記録される。出力は続く `<local-command-stdout>` に入り、ANSI エスケープを含むことがある（`src/server/providers/claude.ts`）。
- 作業中に送った発言は、ツール実行の合間に読み取られると、ユーザー発言ではなく `attachment` 行の `queued_command` として記録される。応答の後に読み取られたときは、通常のユーザー発言になる。`queued_command` にはタスクの完了通知や別のエージェントからの連絡も入るため、`origin.kind` が `human` のものだけを表示する（`src/server/providers/claude.ts`）。
- 返答が始まる前に中断すると、送った発言が TUI の入力欄へ戻り、残しておくと次の送信内容とつながってしまう。複数行や長い文は `[Pasted text #1 +3 lines]` のように略されるため、本文は会話の記録から取得して GUI に返し、入力欄は Ctrl+C 1回で消す。入力欄が空のときの Ctrl+C は終了の操作になるため、記録上の最後の発言が入力欄に残っていることを確かめてから送る。なお、待機中の発言があるときは、入力欄に戻さず続けて読み取る（`src/server/providers/claude.ts`、`src/server/terminal/messages.ts`）。
- 応答を終えた後に届いたバックグラウンドタスクの通知は、`origin.kind` が `task-notification` のユーザー発言として記録され、エージェントの次のターンを始める。本文は `<task-notification>` で囲まれ、タスク名は `<summary>` の引用符の中に入る（`src/server/providers/claude.ts`）。
- 初期化応答のモデル一覧では、最新版を指す別名（`opus`・`sonnet`・`fable`・`haiku`）の後ろに、旧バージョンが `claude-` で始まる ID で並ぶ。選択肢には `claude-` で始まらない別名だけを出す。別名の並びはグレード順ではないため、カタログの説明（Fable が最難関向け、Haiku が最速）に沿って Fable・Opus・Sonnet・Haiku の順に並べ替える（`src/server/providers/models.ts`）。

## Antigravity（agy）

- `transcript.jsonl` は長い本文やツール引数の途中を `<truncated N bytes>` に置き換える。会話履歴の表示では省略されない `transcript_full.jsonl`（ない場合は `transcript.jsonl`）を読み、一覧の集計では軽い `transcript.jsonl` を使う（`src/server/providers/agy.ts`）。
- 圧縮直後は端末タイトルに圧縮前の使用量が残る。transcript の `CHECKPOINT` が `DONE` になったら、次の `PLANNER_RESPONSE` に `input_tokens` が記録されるまで、会話画面と会話一覧の使用量を隠す。圧縮処理自体の入力トークン数は使わない（`src/server/providers/agy.ts`）。
- 端末タイトルにコンテキスト使用量とモデル名、エフォートを出す。agy 1.6.0 では送信前の会話 ID が空の場合があり、モデル情報だけは空の ID でも使う。モデル名の末尾にエフォートが付く場合はバッジとの重複を避ける。旧形式のタイトルで起動済みの端末ではフッターから読み取る。
- Linux では、agy は進行中の会話の presence lock ファイルを開いたままにする。プロセスが開いているファイルから、進行中の会話 ID を特定する（`src/server/providers/agy.ts`）。
- `/new` は、最初の発言で transcript が作られる前に lock を取る。transcript がない lock も、進行中の会話として扱う（`src/server/providers/agy.ts`）。
- `--dangerously-skip-permissions` は `--mode` と独立している。フルアクセスを指定した場合はフッターの実行モードより起動時の指定を優先して表示する。
- フッター右下の先頭の項目（`auto · Gemini 4 Hydrogen · low` の `auto`）は、`--mode` で指定する実行モード（accept-edits・auto・plan）を表す（`src/server/providers/model-info.ts`）。
- 作業中に送った発言は、ターンが終わるまで transcript に残らない。複数あれば改行でつないだ1件の発言になる（`src/server/conversation/queue.ts`）。
- 割り込み送信では、停止を確認し、同じ端末・会話が idle に戻ったときだけ Enter を押す。待機中の発言はまとめて入力欄に戻るため、本文を貼り直すと重複する（`src/server/terminal/messages.ts`）。
- 待機中の発言があるときに中断すると、発言は送信されずに TUI の入力欄へ戻る。残しておくと次の送信内容とつながるため、行数分の Ctrl+U と Backspace で消す。Esc の2連打でも消えるが、入力欄が空だと巻き戻しメニューが開き、次の送信が捨てられる。Ctrl+C は2回で CLI が終了する（`src/server/terminal/messages.ts`）。
- ツールをキャンセルしてもターンの中断にはならない。そのため GUI から停止を確認した時刻を別ファイルに記録し、中断の表示に使う（`src/server/providers/agy.ts`）。
- `run_command` の引数は、JSON 文字列としてさらにエンコードされている。結果は ID を持たない `GENERIC` 行として、呼び出しと同じ順に続く（`src/server/providers/agy.ts`）。
- `run_command` の結果の本文は、`Created At:` と `Completed At:` の行で始まる。所要時間はこの差から求めるため、秒単位になる。終了コードは続く `Command exited with code N.` の行から読む。行の `exit_code` は欠けることがあるため使わない（`src/server/providers/agy.ts`）。
- `!` で実行したコマンドは transcript に残らず、`history.jsonl` に `type: "shell"` の行としてコマンドと時刻だけが残る。会話の DB やログにも出力は残らず、取得できない。そのため出力の代わりに、TUI で確認するよう案内する（`src/server/providers/agy.ts`）。
- 貼り付けた文が `!` で始まっていても、シェルモードにはならず、通常の発言としてモデルに渡る。モデルが自分の判断で実行することがあるため、動いているように見える。`hc keys` では `!` を打てないため、GUI のシェルモードは Codex と Claude Code だけで使える（`src/shared/shell-command.ts`）。
- 生成した画像は `brain/<会話の ID>/` の直下に保存される。サブエージェントが作った画像も親の会話のフォルダーに入り、親の transcript には `SYSTEM_MESSAGE` の本文としてパスが届く。そのため行の種類を問わず、自分の会話のフォルダー直下を指す画像のパスが最初に出た時点で生成されたとみなし、次の返信に付ける。作業用の画像が入る `scratch/` は対象にしない（`src/server/providers/agy.ts`）。
- `agy models` には、Gemini 4 系と Helium のほかに Orchestrator（`gemini-pro-orchestrator…`）と Claude のモデルも並ぶ。選択肢には `gemini-` の後に数字が続くモデルと `gemini-helium` だけを出す（`src/server/providers/models.ts`）。

## HTML プレビュー

- エージェントが作ったページのスクリプトに hwcx の API を操作させないため、`allow-same-origin` を付けない sandbox を iframe と CSP ヘッダーの両方で指定する。この状態ではログインの Cookie（`SameSite=Strict`・`/api` 限定）が届かないため、CSS や画像は URL に含めたトークンで許可する（`src/server/conversation/page-previews.ts`）。
- sandbox 内のページはオリジンを持たず、フォントと ES モジュールの読み込みに CORS の許可が必要になる。トークンを知らなければ読めないため、`Access-Control-Allow-Origin: *` を返す（`src/server/conversation/page-previews.ts`）。
- CLI はページ内の画像を `file://` で指定することがある。ブラウザでは読み込めないため、`<img>` に限り、配信時にプレビューの URL へ置き換える（`src/server/conversation/page-previews.ts`）。
- ページの元のテキストやダウンロードは `/api` から返す。ここで HTML がページとして開かれると sandbox の外でスクリプトが動くため、必ず `attachment` を付ける（`src/server/conversation/linked-files.ts`）。

## 全画面のファイルプレビュー

- 「戻る」の操作で会話に戻れるよう、開くときに同じ URL の履歴を1つ積む。×ボタンなどで閉じたときは、その履歴をアプリ側から戻す（`src/client/projects/file-preview.tsx`）。
- ファイル一覧からファイルを開いたときや、一覧経由のプレビューを閉じた状態から開き直したときは、一覧に戻れるよう履歴を2段積む。何段目かは `history.state.filePreview` に持ち、×ボタンではその段数だけまとめて戻す（`src/client/projects/file-preview.tsx`）。
- `popstate` は、「戻る」だけでなく `#` のリンクを押したときにも発生する。会話の横に並べているときにそのたびに閉じると、エージェントを切り替えるたびに閉じてしまうため、全画面のときだけ閉じる（`src/client/projects/file-preview.tsx`）。
- 画面端からのスワイプで戻ると、ブラウザ側で遷移アニメーションが付くことがある。二重に動かないよう、`hasUAVisualTransition` が `false` と分かる場合以外は、戻る操作で閉じるアニメーションを付けない（`src/client/projects/file-preview.tsx`）。
- ファイル一覧のアイコンは、同梱の Nerd Font（`src/client/fonts/jetbrains-mono-nerd.woff2`）の字形を文字コードで指定する。字形とコードは [Nerd Fonts の一覧](https://www.nerdfonts.com/cheat-sheet)で探せる（`src/client/projects/file-icon.tsx`）。

## 利用枠

- 値は各 CLI の読み取り専用の機能から得る。資格情報ファイルは読まず、内部 API も直接呼ばない。CLI の出力にはアカウント情報が含まれるため、保存・ログ出力・応答への転記はしない（`src/server/usage/`）。
- CLI を機械的に呼び続けないよう、サーバーに周期タイマーを置かない。ブラウザからの要求時だけ、自動は15分、手動は1分の間隔を空けて取得する。間隔は全端末で共有する（`src/server/usage/usage.ts`）。
- Claude Code は未ログインでも `/usage` が成功するため、先に `claude auth status --json` で判定する。`--safe-mode` を付けることで、取得のたびにユーザーの hook やプラグインが動くのを防いでいる。`/usage` の出力はテキスト形式のため、`TZ=UTC` で起動して「Current session」と「Current week (all models)」の行だけを読む（`src/server/usage/claude.ts`）。
- agy は未ログインで `/usage` を実行するとログイン待ちで止まるおそれがあるため、先に `agy models` で判定する。`3p-` で始まる枠はリセット時刻を持たないため、`gemini-` の枠だけを読む（`src/server/usage/agy.ts`）。
- Codex の `primary` は5時間枠とは限らない。枠の種類は `windowDurationMins` で見分ける（`src/server/usage/codex.ts`）。

## xterm.js

- xterm.js は既定で Ctrl+V を `^V` として端末に送り、ブラウザの貼り付けを止める。PC から貼り付けられるよう、Ctrl+V だけは xterm.js に処理させずブラウザに任せる（`src/client/projects/terminal.tsx`）。
- スマホから HTTP で IP アドレスを開くと安全なコンテキストにならず、`navigator.clipboard` が使えない。そのため TUI の貼り付けボタンは、OS の貼り付けメニューが使える入力欄を表示する（`src/client/projects/terminal.tsx`）。
- xterm.js 6.0.0 は指でのスクロールに対応していないため、指の動きを行数に換算してスクロールさせる。Claude Code と Codex は代替画面で動き、マウスのホイールを自分で処理するため、1行につき1回のホイール操作として送る。Antigravity は通常画面で動くため、xterm.js に残る履歴をスクロールする（`src/client/projects/terminal.tsx`）。

## 認証

- セッション Cookie の値は「有効期限:ランダムな ID」の形式。古い Cookie には有効期限しか入っていないため、先頭の要素だけを有効期限として読む（`src/server/auth/auth.ts`）。
- Bun は `req.url` を接続のスキームと `Host` ヘッダーから組み立てるため、Caddy などのリバースプロキシが HTTPS を終端して平文で中継すると、ブラウザが送る `Origin`（`https://…`）とスキームだけが食い違う。そのため Origin の確認では、`X-Forwarded-Proto` が `https` のときだけスキームを `https:` に置き換えて比べる。ブラウザは別オリジンのページからこのヘッダーを付けられず（fetch はプリフライトで止まり、WebSocket は任意のヘッダーを付けられない）、直接叩けば `Origin` 自体を自由に付けられるため、送信元の IP では絞らない（`src/server/auth/auth.ts`）。

## Git

- `git status` はインデックスを更新するためにロックを取ることがあり、エージェントの Git 操作と競合する。そのため、ファイル一覧では `--no-optional-locks` を付ける（`src/server/conversation/workspace-tree.ts`）。
- `git diff` は `@@` の行に直前の見出しや関数名を添えるが、80バイトで切り詰めるため日本語が途中で壊れ、文字コードを判定できなくなる。そのため、差分を返すときにこの部分を取り除く（`src/server/conversation/workspace-tree.ts`）。
- `.env` などを誤って表示しないよう、隠しファイルは Git に登録済みのものだけを一覧に出し、中身もその対象に限って返す（`src/server/conversation/workspace-tree.ts`、`src/server/conversation/linked-files.ts`）。
- ワークツリー間でリモート追跡ブランチを共有するため、Fetch はリポジトリ単位で実行する。Pull は作業ファイルも更新するため、選択したワークツリーでのみ実行する。
- 登録プロジェクトが多くても負荷が集中しないよう、自動の状態取得はクライアントから同時に2件まで、サーバーの `git fetch` は全体で同時に4件までに絞る。ブラウザの同時接続数（HTTP/1.1 では同じホストに6本）を Git の取得で埋めると、ほかの API が待たされるため、クライアント側でも絞る（`src/client/projects/git-store.ts`、`src/server/projects/sync.ts`）。
- `git for-each-ref` の `%(upstream:track)` はロケールによって表記が変わる。`LC_ALL=C` を指定して `ahead`、`behind`、`[gone]` を読み取る。
- マージ済みブランチの判定は、ローカルのデフォルトブランチに加えて `origin/<デフォルトブランチ>` も対象にする。ローカルが Pull 前のときやメインの作業先が別ブランチを開いているときは `git branch -d` が失敗するため、あらかじめ祖先判定でマージ済みを確認したブランチに限って `git branch -D` で削除する（`src/server/projects/cleanup.ts`）。
- 作成元から一度もコミットしていないブランチも祖先判定ではマージ済みになるため、ブランチの reflog の最新の記録が `branch: Created from ...` のままなら「コミットなし」として区別する。作成後に `origin/main` が進んでも見分けられる。reflog が無効なときは区別せずマージ済みとして扱う（`src/server/projects/cleanup.ts`）。
- ワークツリー整理の一覧取得で複数の作業先を調べるときも、エージェントの Git 操作と競合しないよう `git status` に `--no-optional-locks` を付ける（`src/server/projects/cleanup.ts`、`src/server/projects/repositories.ts`）。

## 自己再起動

- `systemctl --user restart` は、hwcx と一緒に、hwcx が起動した再起動コマンドも止める。そのため hwcx が終了コードを受け取れるのは、再起動しなかったときだけになる。終了コードが 0 でも「再起動していない」と伝える（`src/server/self-restart/self-restart.ts`）。
- Pull の応答を返し終える前に再起動が始まると、画面では Pull が失敗したように見える。そのため、応答が届くだけの間を置いてからコマンドを起動する（`src/server/self-restart/self-restart.ts`）。
- Bun は通信のない接続を既定の10秒で切る。ビルドを含む再起動コマンドはそれより長くかかることがあるため、失敗を待つ要求だけは時間制限を外す（`src/server/app.tsx`）。
- 失敗を待つ要求は、hwcx の再起動でも、スマホのスリープなどの通信断でも切れる。画面からは区別できないため、つながるまで問い合わせ直す。再起動していれば新しいサーバーは失敗を持たないので、何も表示されない（`src/client/settings/self-restart-store.ts`）。
- Pull すると、再起動する前に HEAD が進む。問い合わせのたびに Git から読むと、古いサーバーが新しいコミットを返してしまうため、起動時に読んだ値を使い続ける（`src/server/self-restart/revision.ts`）。

## Hono（hono/jsx/dom）

- 並べ替えるリストの項目には `memo` を使わない。再描画を省いた項目には並べ替え前の「次の要素」が残り、後でその項目だけが更新されると、誤った位置に移動してしまう（`src/client/projects/projects.tsx`）。
- 後ろに兄弟要素が続くコンポーネントは、1つの要素で囲んで返す。複数の要素を返すと、そのコンポーネントだけが更新されたときに要素が入れ直され、開いているダイアログが最前面から外れたり（`src/client/usage/usage.tsx`）、ホバーの背景がちらついたりする（`src/client/projects/file-tree.tsx`）。
- 会話の `History` は複数の要素を返すため、`.messages` の中では最後に置く。後ろに兄弟要素があると、更新のたびに全メッセージが入れ直され、表示済みの返答の演出が再生し直される（`src/client/projects/conversation.tsx`）。
- `useEffect` の処理は `requestAnimationFrame` で遅れて動く。タブが裏にある間などにコンポーネントが表示されてすぐ消えると、消えた後で処理が始まり、クリーンアップも実行されない。その中でタイマーを開始すると、消えたコンポーネントが画面に戻ってしまう。そのため経過時間は、コンポーネントごとにタイマーを持たず、共有の Signal を読んで表示する（`src/client/projects/elapsed.tsx`）。
- 会話を切り替えたときのスクロール位置の復元は `useEffect` で行う。`useLayoutEffect` の時点では、履歴と同時に表示する入力欄のレイアウトがまだ決まっておらず、会話の表示領域が一時的に高くなる。そのため、下端に近い位置を復元すると、実際の高さに合わずに下へ丸められる（`src/client/projects/conversation.tsx`）。

## Prism

- 言語ごとのファイルは、グローバル変数の `Prism` に文法を登録する。そのため、`prism-global.ts` を言語のファイルより先に読み込む。ほかの言語を土台にする文法は、読み込む順番も影響する（`src/client/projects/prism.ts`）。
- `Prism.tokenize` だけでは、JSX の本文がコードとして扱われ、PHP も解析できない。`before-tokenize` と `after-tokenize` のフックも実行する（`src/client/projects/syntax.ts`）。
- YAML の標準文法は、`http://x/#y` の `#y` をコメントとして扱い、`|` による複数行文字列を空行で打ち切る。この2つは自前のパターンに差し替える（`src/client/projects/prism.ts`）。
- 差分は、まとまりごとに変更前と変更後を別々に解析する。複数行のコメントや文字列の途中から始まるまとまりでは、色分けがずれることがある（`src/client/projects/diff.ts`）。

## 手動圧縮の実測（#16）

2026-12-19 に hc 0.1.23 と tmp の3端末で、GUI の圧縮ボタンと TUI のキー入力を確認した。hc 内からの `hc send` は送信元タグ付きの通常発言になったため、TUI では `hc keys` を使った。3端末とも成功時に working → done、中断操作（`hc interrupt`）で working → idle を観測した。GUI でも更新ストリーム経由で圧縮中から完了に変わり、使用量が消えた。working は通常の発言でも同じなので、それだけでは圧縮を識別できない。

| CLI                 | 実行中                                                             | 成功時                                                                                            | 中断時                                                      |
| ------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Codex 0.179.0       | task_started のみ。turns/list 由来の表示には発言も区切りもまだない | compacted → token_count → ContextCompaction の item_completed → task_complete。単独の圧縮ターン   | turn_aborted が残るが、圧縮の発言も区切りも復元できなかった |
| Claude Code 2.1.353 | コマンドはまだ記録されない                                         | compact_boundary の compactMetadata.trigger は manual。その後に開始時刻付きのコマンドが追記された | コマンドも区切りも残らなかった                              |
| Antigravity 1.6.1   | USER_INPUT に /compact が残る                                      | SYSTEM の CHECKPOINT が DONE。created_at は入力と同じ秒で、完了を観測した時刻とは異なる           | USER_INPUT だけが残った                                     |

会話画面と一覧では Codex は同じログの末尾と全体、Claude は使用量ファイルと応答の usage、Antigravity は端末タイトルと transcript をそれぞれ参照する。圧縮完了後に次の応答の使用量が記録されるまで、完了直前の値やタイトルに残った値は使えない。

ブラウザーを再読み込みしてもサーバー内の送信情報は使える。hwcx 自体の再起動で失うと、履歴と hc を改めて読むだけでは Codex と Claude の実行中の操作種別や中断した操作を特定できない。Antigravity は直近の入力と working の開始時刻を照合できる。手動操作の成功は3端末とも履歴から復元できた。自動圧縮、Codex と Antigravity の処理失敗は未再現。単独ターンや CHECKPOINT だけで手動と断定できるかは未確認。

追加の実測では、Claude で成功直後に再度圧縮すると区切りが増えず、コマンドに続く system の local_command に `Not enough messages to compact.` が残った。中断時には hc が stopped を返した直後の入力欄が空でも、約70ms後には `/compact` が入力欄に戻っていた。そのまま送信すると次の発言が圧縮の引数になる。

## 圧縮表示の判定と制約（#15）

- GUI からの送信が受け付けられたら、サーバーはエージェントと会話ごとに送信時刻と送信直前の履歴の長さを保持する。送信時刻を経過時間の起点にし、履歴にコマンドが現れるまで発言を補う。秒単位の記録と照合するため、時刻は送信秒の先頭から比較する。履歴が追記されることを前提とする。
- 送信前から続く idle は無視する。開始を確認できない場合は10秒後に一度だけ更新を促す。working を確認した圧縮にはこの制限を適用しない。後続の記録、停止、失敗、入力待ち、実行終了で進行表示を解除する。成功の区切りは CLI の圧縮完了記録だけから作る。
- TUI からの操作や hwcx 再起動後は、現在の working と対応する末尾の `/compact` がある場合だけ圧縮中と表示する。操作を識別できない場合は通常の処理表示にし、hc の状態変更時刻を使う。CLI に残らない中断操作はサーバーのメモリでのみ補うため、hwcx 再起動後は復元できない。
- Codex は単独の圧縮ターンだけを手動と推定し、completed で区切りを出す。Claude は自動の区切りを手動コマンドと組み合わせず、古い形式では時刻で順序を補う。メッセージ不足の記録は失敗として扱う。GUI で Claude の圧縮を停止したときは250ms後に入力欄を確認し、引数のないコマンドが戻っていれば取り除く。Antigravity は明示的な入力だけを発言にする。
- 各プロバイダーは会話画面と一覧に対し、最後の圧縮完了より後の使用量を確認できるまで値を返さない。会話画面ではプロバイダーが返した値をそのまま使い、古い端末タイトルで補わない。

## エージェント間通信

- Antigravity の `--add-dir` は指定したディレクトリを編集可能な作業先に加える。プラグインだけをこのディレクトリに置き、サーバーが照合するトークンと許可記録は外に置く。旧版で起動した端末は再起動や終了のために識別できるようにする。旧作業先の認証情報と許可記録は引き継がず、再起動後に新しい設定で送信する。
- MCP の HTTP タイムアウトは確認待ちの 50 秒と、下書きが残った端末への送信を含む通常の送信タイムアウト 75 秒を合わせて 130 秒に設定する。相手の回答は別の送信で届くため、送信後に相手の状態をポーリングする必要はない。
- 送信元の識別には履歴を通して完全な ID を残す。GUI はユーザーメッセージ冒頭の `[hwcx agent <24桁のID> <種類> <UUID>]` と直後の改行を表示用に解釈する。旧形式の `[hwcx agent <24桁のID>]` と旧ツール `send_message` は返信不要の通知として扱う。カードは表示上の区別に使い、送信の認証や許可判定には使わない。
- 送信側の CLI 履歴には送った本文が残らない場合があるため、状態ディレクトリの `exchanges.sqlite` に送受信者、会話 ID、種類、本文と時刻を記録する。Request と Response は UUID を共有する。返信先は記録から求め、相手や会話が変わった場合は送らない。
- 開発サーバーのプレビュー用ポート・URL 規約は、Claude Code と Codex では MCP `initialize` 応答の `instructions` 経由で直接モデルへ渡る。Antigravity（1.6.1）は MCP の `instructions` をシステムプロンプトへは展開せず `<appDataDir>/mcp/<server>/instructions.md` への遅延読み込みとするため、`--add-dir` で渡しているプラグイン配下に `rules/AGENTS.md` を書き出して常時ルールとして読み込ませる（未設定時は削除する）。いずれもスキルをオフにしたエージェントに届き、CLI の起動引数を変えないため既存端末との照合にも影響しない（`src/server/messaging/config.ts`、`src/server/messaging/mcp.ts`）。

## MCP サーバー一覧の取得

- サーバーのカレントディレクトリのまま CLI を起動すると、Claude Code の `.mcp.json` や `~/.claude.json` の `projects[cwd]`、Codex の信頼済み `.codex/config.toml` などのプロジェクト固有 MCP が混入する。そのため、3 CLI とも `authDir` 配下に作成した空の一時ディレクトリを `cwd` にして起動し、完了後に削除する（`src/server/mcp/mcp.ts`）。
- hwcx ビルトインのツール一覧は `src/server/messaging/mcp.ts` の `tools` を export して共有し、二重管理しない。
- Codex は `codex app-server --stdio` を空の `cwd` で起動し、`config/read` で無効化済みを含むローカル設定を取得したうえで、`mcpServerStatus/list`（`detail: "toolsAndAuthOnly"`）を `nextCursor` でページ送りしながら全件取得する。応答完了時とタイムアウト超過時にはプロセスを確実に終了する。`codex_apps` は単一サーバーに束ねられて返るため、`toolListMeta["openai/apps"]` と各ツールの `_meta.connector_id`（または `connectorId`）でコネクタ単位に分割し、名前がなくツール 0 件の内部エントリは除外する。`mcpServerStatus/list` 自体は `config.apps` の個別無効化を除外せず全コネクタを返すため、`config/read` の `config.apps`（`_default.enabled` と各コネクタの `enabled`）および `config.features.apps` と突き合わせて有効・無効を判定する。API キー運用などで `codex_apps` が含まれない場合もエラーにせず 0 件として扱う。有効・無効の切り替えは `config/value/write`（`mergeStrategy: "upsert"`）で `features.apps`、`apps.<connectorId>.enabled`、`mcp_servers.<name>.enabled` に書き込み、書き込み処理はプロバイダー単位で直列化する（`src/server/mcp/codex.ts`、`src/server/mcp/mcp.ts`、`src/server/providers/codex.ts`）。
- Claude Code は、`src/server/providers/models.ts` の初期化コマンドが `--strict-mcp-config` 付きで外部 MCP を読まないため流用しない。また `claude mcp list` はパイプ出力でも制御文字が混ざるため使わない。代わりに `--settings '{"disableAllHooks":true}'` を付けて `SessionStart` フックを抑止しつつ `stream-json` の `initialize` → `mcp_status` を呼び、stdin を開いたまま一定間隔でポーリングして `connectorsPending` と `pending` の解消を待つ。上限時間（9 秒）を超過した場合はプロセスを終了し、取得済みの未完了項目は `pending` として返す。Claude Code の `claude mcp` には有効・無効のサブコマンドがなく、トップレベルの `disabledMcpServers` も無視され、`control_request` の `mcp_toggle` は `~/.claude.json` のプロジェクト単位設定（`projects[...].disabledMcpServers`）にしか保存されない。そのためグローバルの切り替えには `~/.claude/settings.json`（`CLAUDE_CONFIG_DIR` 設定時はその配下）の `disableClaudeAiConnectors`（一括）と `deniedMcpServers` の `{ serverName }` 単一キー指定（個別）を使う。`deniedMcpServers` や `disableClaudeAiConnectors` で無効化した項目は `mcp_status` から消えるため、`settings.json` から `disableClaudeAiConnectors` と `{ serverName }` 単一キーのみを読んで無効状態として補完する（`serverUrl` などの別形式のルールはクライアントに返さず、書き込み時もそのまま保持する）。プラグイン由来（`plugin:`）は対象外とする（`src/server/mcp/claude.ts`）。
- Antigravity は `agy mcp list` に `--json` がなく人間向けテキストの解析が不安定なため使わず、`~/.gemini/config/mcp_config.json` を直接読んでサーバー名と `disabled` のみを取得する（ファイルが存在しない場合や 0 バイトの空ファイルは 0 件として扱う）。グローバルプラグイン由来のサーバーは `agy plugin list --json` からプラグインの `enabled` と `mcpServers` を取得する。外部 MCP のツール一覧は未対応とし、`tools` を設定しない（`src/server/mcp/agy.ts`）。
- MCP 設定やエラー出力には認証トークン付き URL・HTTP ヘッダー・コマンド引数・環境変数が含まれうるため、すべてのプロバイダーで除外リストではなく許可リスト方式で `name` / `source` / `status` / `tools` のみを組み立てて返す。CLI の `stderr` はクライアントへ返さず、未導入（`ENOENT`）と取得失敗 / タイムアウトの固定文言のみを表示する。また Bun の既定タイムアウト（10 秒）で切断されないよう `/api/mcp/*` のタイムアウトを 30 秒に設定する（`src/server/mcp/`、`src/server/app.tsx`）。
