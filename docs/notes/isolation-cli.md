# 隔離エージェント（CLI とログイン）

設計・実測の記録は #87・#102・#110 を参照。

## Claude Code

- コンテナの中の PID は、hc が返す PID と一致しない。Claude Code の会話は、エージェント専用の `sessions/` にあるファイルを作業先だけで照合する。古いファイルが残ると前の会話と取り違えるため、起動のたびに消す（`src/server/providers/claude.ts`、`isolation/launch.ts`）。
- `claude auth status` は、無効なトークンでもログイン済みと返す。登録時は、短いリクエストを実際に送って確かめる（`src/server/isolation/token-check.ts`）。
- 新しい HOME で起動すると、初回設定が `platform.claude.com` に接続しようとして止まる。`.claude.json` に初回設定の完了を書いておく（`src/server/isolation/claude-cli.ts`）。

## Antigravity（agy）

- SQLite は、開いたファイルを渡せず、WAL もパスから探す。隔離エージェントの DB は、確かめながら複製したものを開く。本体より先に WAL を複製しないと、その間に本体へ移った内容が抜ける（`src/server/providers/agy.ts`）。
- agy の会話は、PID で調べるロックの代わりに、端末タイトルの ID で見分ける。ロックのファイルは会話を切り替えても残り、更新時刻も変わらないため、今の会話を見分けられない（`src/server/providers/agy.ts`）。
- agy の認証は、空の `antigravity-oauth-token-unified-session` もそろっていないと未ログインとして扱われる（`src/server/isolation/agy-login.ts`）。
- agy は、最初の発言を送る前に `www.googleapis.com` で利用資格を確かめる。つながらないと、発言を送らないまま待機中になる（`src/server/isolation/agy-cli.ts`）。
- `agy` コマンドは、環境変数を設定して本体を呼び出すシェルスクリプトの場合がある。スクリプトだけをマウントしても本体が見つからないため、`exec` の行から本体を探す（`src/server/isolation/container.ts`）。
- agy は、`~/.gemini/config/rules/` のファイルを、`trigger: always_on` がないと読み込まない（`src/server/isolation/agy-cli.ts`）。
- agy はルールのファイルを約 24,000 バイトで切り捨てる。使えるツールと隔離環境の案内は、長くなりうるシステムプロンプトの本文より前に置き、ツールの一覧にも上限を設ける（`src/server/isolation/capability-prompt.ts`）。
- agy の `--prompt-interactive` で送った発言は `history.jsonl` に残らない。作成時の指示だけで始めた会話も一覧に出すため、隔離エージェントでは `conversation_summaries.db` から読む（`src/server/providers/agy.ts`）。
- 作成時の指示をまだ送っていないときは、起動後に `/new` を送らない。その指示で始まる会話と入れ替わるおそれがある（`src/server/projects/launch.ts`）。

## Codex と ChatGPT ログイン

- Codex には認証を渡さず、hwcx が要求にトークンを付けて送る。更新用のトークンは使うたびに入れ替わるため、コンテナに渡すと、中で更新されたときに hwcx と、ほかの隔離エージェントのログインが切れる（`src/server/isolation/chatgpt-relay.ts`）。
- ChatGPT のトークンの更新は、同時に1つだけにする。同じ更新用のトークンを2回使うと、ログインごと無効になる（`src/server/isolation/chatgpt-login.ts`）。
- ログインを期限切れにするのは、更新用のトークンが使えないと OpenAI が答えたときだけにする。通信の失敗や一時的な障害でも消すと、利用者が何度もログインし直すことになる（`src/server/isolation/chatgpt-login.ts`）。
- ログインの URL は、終わるまで同じものを返す。開くたびに作り直すと、別のタブに戻って画面を読み直しただけで、許可した結果を受け取れなくなる（`src/server/isolation/chatgpt-login.ts`）。
- ログアウトしたら、発行されたクライアント ID も忘れる。ID は許可したアカウントに結び付いているため、残すと別のアカウントでログインできない（`src/server/isolation/chatgpt-login.ts`）。
- ログインの処理中にログアウトされたら、結果を保存せずに失効させる。保存すると、ログアウトした後に中継がまた使えるようになる（`src/server/isolation/chatgpt-login.ts`）。
- 401 の後に送り直すのは、最初と同じログインのときだけにする。待つ間に別のアカウントに切り替わっていると、前のアカウントの会話を送ってしまう（`src/server/isolation/chatgpt-login.ts`）。
- ログインの保存や削除は、更新が動いていないと確かめた直後に、`await` を挟まずに行う。間が空くと、そこで始まった更新が、古いログインを保存し直す（`src/server/isolation/chatgpt-login.ts`）。
- Codex の本体は、入っているフォルダーごとマウントする。隣にある `codex-code-mode-host` や `rg` を相対パスで探すため、本体だけではコマンドを実行できない（`src/server/isolation/codex-program.ts`）。
- 隔離した Codex の会話の一覧と履歴は、使い捨てのコンテナで動かした `codex app-server` から読む。外側で動かすと、隔離エージェントが書き換えた設定のフックや MCP が、隔離の外で実行される（`src/server/isolation/codex-program.ts`）。
- `codex app-server` が返す記録のパスは、隔離エージェントが書き換えられる。専用の HOME の中を指すものだけを読まないと、普段の会話を表示する（`src/server/providers/codex.ts`）。
- 指示を送り終えたかは、コンテナを使わず、記録のファイルから調べる。状態を確かめるたびに呼ばれるため、毎回コンテナを起動すると表示が遅れる（`src/server/providers/codex.ts`）。
- Codex の `plugins` と `apps`、利用状況の送信は、設定で切る。残すと、起動のたびに拒否した接続先が増え、エージェントが自分で開こうとした先と見分けにくい（`src/server/isolation/codex-cli.ts`）。
- 履歴を読むコンテナは、読み終えるたびに名前を指定して強制的に消す。`docker run` を止めても、中の処理が固まっていると、専用の HOME に書き込める状態で残る（`src/server/isolation/codex-program.ts`）。
