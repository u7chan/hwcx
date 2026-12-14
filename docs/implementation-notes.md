# 実装メモ

コードの名前だけでは伝わらない、外部 CLI や hc の挙動に依存する事情をまとめます。

## hc（herdr-core）

- `hc connect` のフレームは、channel（u32 LE）、kind（u8）、payload の長さ（u32 LE）、payload の順に並ぶ（`src/server/terminal/websocket.ts`）。
- `terminal.send` の送信条件に指定できるのは idle と working だけ。確認待ち（blocked）の端末への送信は、force を付けない限り hc が拒否する（`src/server/terminal/messages.ts`）。
- スラッシュコマンドはモデルのターンを始めないため、hc の応答は5秒待たないと返らない。そこで `/clear` や `/resume` では、端末の会話が実際に切り替わったかどうかで送信完了を判断する。Codex は hc の応答より先に端末タイトルの変化を検知した時点で完了とし、それ以外は hc の応答後に切り替えを確かめる（`src/server/terminal/messages.ts`）。
- 端末の画面は、モデル情報を読み取るために CLI のフッター行だけを解析する。端末の行をそのままクライアントに渡してはならない（`src/server/providers/model-info.ts`）。

## Codex

- 別に起動した app-server からは、CLI で進行中のターンが「中断」と報告されることがある。端末が作業中なら、最後のターンを進行中として扱う（`src/server/providers/codex.ts`）。
- `/new` 直後のスレッドは、最初の発言まで保存されない。スレッドが見つからなければ、空の履歴として扱う（`src/server/providers/codex.ts`）。

## Claude Code

- プラグインディレクトリの引数は、既存の端末と照合するため `src/server` から見た相対表記のまま渡す。表記を変えると、起動済みの端末を同じエージェントの端末と判定できなくなる（`src/server/providers/commands.ts`）。

## Antigravity（agy）

- agy は Linux では、進行中の会話の presence lock ファイルを開いたままにする。プロセスが開いているファイルから、進行中の会話 ID を特定する（`src/server/providers/agy.ts`）。
- `/new` は、最初の発言で transcript が作られる前に lock を取る。transcript がない lock も、進行中の会話として扱う（`src/server/providers/agy.ts`）。
- ツールのキャンセルは、ターンの中断を意味しない。そのため GUI から停止を確認した時刻を別ファイルに記録し、中断の表示に使う（`src/server/providers/agy.ts`）。

## 認証

- セッション Cookie の値は「有効期限:ランダムな ID」の形式。古い Cookie には有効期限しか入っていないため、先頭の要素だけを有効期限として読む（`src/server/auth/auth.ts`）。
