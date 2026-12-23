# エージェント間通信

- Antigravity の `--add-dir` は、指定したフォルダーを編集できる作業先に加える。そのため、ここにはプラグインだけを置き、サーバーが照合するトークンと許可記録は外に置く。以前の置き場所（`legacyPluginDir`）で起動した端末も、再起動や終了のために照合できるようにしている（`src/server/messaging/config.ts`、`src/server/providers/commands.ts`）。
- MCP の HTTP タイムアウトは確認待ちの 50 秒と、下書きが残った端末への送信を含む通常の送信タイムアウト 75 秒を合わせて 130 秒に設定する。相手の回答は別の送信で届くため、送信後に相手の状態をポーリングする必要はない。
- 送信元は、ユーザー発言の冒頭に付く `[hwcx agent <24桁のID> <種類> <UUID>]` で見分ける。この印は表示の区別にだけ使い、送信の認証や許可の判断には使わない。旧形式の `[hwcx agent <24桁のID>]` も、返信不要の通知として読む。
- 送信側の CLI の履歴には、送った本文が残らないことがある。そのため、送受信の記録は状態ディレクトリの `exchanges.sqlite` に残し、返信先もここから求める。
- 依頼への返信方法と、開発サーバーのプレビューの決まり（ポートと URL）は、Claude Code と Codex には MCP の `initialize` 応答の `instructions` で渡る。Antigravity（1.6.1）は `instructions` をシステムプロンプトに入れないため、`--add-dir` で渡しているプラグインの下に `rules/AGENTS.md` を書き出して読ませる。どちらも CLI の起動引数を変えないため、既存の端末との照合に影響しない（`src/server/messaging/config.ts`、`src/server/messaging/mcp.ts`）。
- CLI はツールの説明を必要になるまで読み込まないことがある。返信方法を `respond` の説明だけに書くと、受け手が通常の返答で終えてしまい、依頼元に届かない。`instructions` に書いても、依頼が長いと軽いモデルは見落とすため、画面から送る依頼では本文の末尾にも書く（`src/server/messaging/messages.ts`）。
- Antigravity（1.6.1）は MCP のツールを遅延ロードの名前一覧でだけ示すため、受け手が「`respond` は読み込まれていない」と判断して返信をやめることがある。プラグイン名とサーバー名をつないだ `hwcx_hwcx` を `call_mcp_tool` で呼ぶ方法を、Antigravity 用のルールにだけ書く（`src/server/messaging/config.ts`）。
- Antigravity（1.6.3）は最初の発言を受けてから MCP に接続するため、会話の1ターン目は `call_mcp_tool` が渡らず `unknown tool` になることがある。同じターン内では回復しないため、MCP を有効にしたサブエージェントに `respond` を呼ばせるルールを書く（`src/server/messaging/config.ts`）。
- 画面から送った依頼は、依頼元の CLI の会話には残らない。何への回答かを本文に書かせないと、依頼元のモデルは身に覚えのない応答として扱う（`src/server/messaging/messages.ts`）。
- 回答を受け取った後の進め方は、依頼先の回答に書かせず、依頼元へユーザーの発言として送る。ほかのエージェントから届いた文面では、依頼元はユーザーの指示かを確かめられず、修正やプッシュの前で止まる（`src/server/messaging/messages.ts`）。
- Antigravity は、TUI で信頼確認を済ませても会話 ID がないままになる。GUI の「信頼する」と違って `/new` を送る処理が動かないため、待っている依頼の側から会話を始める（`src/server/messaging/messages.ts`）。
- 予約した依頼の完了は、`hc get` の `turn` が予約時より増えたことで判定する。状態だけを見ると、作業していないときの予約がすぐに送られ、短い作業の完了も見落とす（`src/server/messaging/delegation-reservations.ts`）。
- `turn` は中断でも増えるため、正常に終わったかは会話の記録で確かめる。端末を起動し直すと 0 に戻るため、端末の番号が変わったら数え直す（`src/server/messaging/delegation-reservations.ts`）。
- 依頼を送る前に、送信の失敗として保存しておく。送信中に hwcx が再起動すると、保存し直していない予約がもう一度送られ、エージェントが二重に追加される（`src/server/messaging/delegation-reservations.ts`）。
- 「もう一度依頼」を出すかは、保存した失敗理由の文言で決まる。文言を変えると、以前に保存した依頼にはボタンが出なくなる（`src/server/messaging/delegation-reservations.ts`）。
- 予約の送信開始、中止、取り消しは、保存できなければ変更を元に戻す。画面では終わった予約がファイルに有効なまま残ると、再起動後に送られる（`src/server/messaging/delegation-reservations.ts`）。
- 依頼を裏で送っている間も、ユーザーは依頼元の会話に送信できる。同時に送ると依頼元への指示が `working` か `changed` で、依頼元の起動直後は `unavailable` で拒否されるため、会話が切り替わっていなければ送り直す（`src/server/messaging/messages.ts`）。
