# 環境変数

- Bun は、スクリプトに渡す引数から最初の `--` を取り除く。`hwcx-env -- list` と `hwcx-env list` を区別できないため、`--` の有無で動作を変えない（`src/server/environment/command.ts`）。
- Bun は、実行した場所の `.env` と `bunfig.toml` を自動で読む。そのままでは `.env` の値がシェルの値とみなされて登録した値より優先され、アプリの `preload` も `hwcx-env` の中で動くため、起動時の指定で両方を無効にする（`bin/hwcx-env`）。
- 値はコマンドの引数に入れない。引数は、同じサーバーのプロセス一覧から誰でも読める（`src/server/environment/command.ts`）。
- 復号できないシークレットを飛ばして起動すると、アプリが既定値や古い `.env` の値で動き、気づけない。そのため、起動せずに止める（`src/server/environment/command.ts`）。
- 端末で Ctrl+C を押すと、`hwcx-env` と実行中のコマンドの両方に SIGINT が届く。さらに転送すると2回目の Ctrl+C とみなして強制終了するツールがあるため、端末では転送しない（`src/server/environment/command.ts`）。
- 出力は文字の途中で分かれて届き、画像などのバイナリも流れる。UTF-8 として読むと壊れるため、latin1 で1バイトずつ扱う（`src/server/environment/masking.ts`）。
- 値の途中で出力が分かれることがある。値の先頭と一致する末尾は、続きが届くまで出さない（`src/server/environment/masking.ts`）。
- 短い値まで伏せると、無関係な出力が読めなくなる。そのため8文字未満は対象にしない（`src/shared/environment.ts`）。
- 鍵と暗号文は同じユーザーが読めるため、暗号化は保護にならない。設定ファイルを開いたエージェントの会話に、値がそのまま入るのを防ぐためにある（`src/server/environment/encryption.ts`）。
