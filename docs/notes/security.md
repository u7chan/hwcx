# 認証と HTML プレビュー

## 認証

- セッション Cookie の値は「有効期限:ランダムな ID」の形式。古い Cookie には有効期限しか入っていないため、先頭の要素だけを有効期限として読む（`src/server/auth/auth.ts`）。
- Bun は `req.url` を接続のスキームと `Host` ヘッダーから組み立てるため、Caddy などのリバースプロキシが HTTPS を終端して平文で中継すると、ブラウザが送る `Origin`（`https://…`）とスキームだけが食い違う。そのため Origin の確認では、`X-Forwarded-Proto` が `https` のときだけスキームを `https:` に置き換えて比べる。ブラウザは別オリジンのページからこのヘッダーを付けられず（fetch はプリフライトで止まり、WebSocket は任意のヘッダーを付けられない）、直接叩けば `Origin` 自体を自由に付けられるため、送信元の IP では絞らない（`src/server/auth/auth.ts`）。

## HTML プレビュー

- エージェントが作ったページのスクリプトに hwcx の API を操作させないため、`allow-same-origin` を付けない sandbox を iframe と CSP ヘッダーの両方で指定する。この状態ではログインの Cookie（`SameSite=Strict`・`/api` 限定）が届かないため、CSS や画像は URL に含めたトークンで許可する（`src/server/conversation/page-previews.ts`）。
- sandbox 内のページはオリジンを持たず、フォントと ES モジュールの読み込みに CORS の許可が必要になる。トークンを知らなければ読めないため、`Access-Control-Allow-Origin: *` を返す（`src/server/conversation/page-previews.ts`）。
- CLI はページ内の画像を `file://` で指定することがある。ブラウザでは読み込めないため、`<img>` に限り、配信時にプレビューの URL へ置き換える（`src/server/conversation/page-previews.ts`）。
- ページの元のテキストやダウンロードは `/api` から返す。ここで HTML がページとして開かれると sandbox の外でスクリプトが動くため、必ず `attachment` を付ける（`src/server/conversation/linked-files.ts`）。

## `.env` の編集

- `.env` の値は一覧の取得では返さず、キーを指定したときだけ返す。例外をログに出すため、ファイルの中身や値をエラーの文言に含めない（`src/server/conversation/env-file.ts`）。
- シンボリックリンクの `.env` を置き換えるとリンクが普通のファイルに変わり、リンク先が作業フォルダーの外なら範囲外の値も読めてしまうため、どちらも拒否する（`src/server/conversation/env-file.ts`）。
- 二重引用符の中の `\n` や `${NAME}` は、読み込むライブラリが展開する。単一引用符に変えると展開されなくなるため、元の引用符で書ける値は引用符を変えない（`src/server/conversation/env-file.ts`）。
- `git check-ignore` は `--literal-pathspecs` を付けると必ず失敗し、除外済みの `.env` にも警告が出る（`src/server/conversation/env-file.ts`）。
- `.gitignore` に `!.env` があると、`.git/info/exclude` に書いても除外されない。そのため、除外されたかどうかは書いた内容ではなく `git check-ignore` で判定し、除外できなければ警告を出す（`src/server/conversation/env-file.ts`）。
- `.git/info/exclude` は1行が1つのルールで、`!` で始まる行は除外を取り消す。改行を含むパスを書くと、ほかの `.env` の除外まで外れるため、制御文字を含むパスは拒否する。`git rev-parse` もフォルダー名の改行をそのまま出すため、1回の呼び出しで複数の項目を取らない（`src/server/conversation/env-file.ts`）。
- 伏せ字に `type="password"` を使うと、ブラウザがパスワードの保存を提案する。そのため `-webkit-text-security` で伏せる（`src/client/projects/env-file-form.css`）。
