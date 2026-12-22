# サーバーの負荷

- Linux の `MemFree` はファイルキャッシュを空きに含めないため、これで計算すると常に逼迫して見える。Bun の `os.freemem()` は `MemAvailable` を返すので、これを使う（`src/server/host-load/host-load.ts`）。
- `os.cpus()` の時間は起動からの累積で、1回の値からは今の使用率が分からない。サーバーで前回値を持つと複数の画面の取得が混ざって間隔が不揃いになるため、累積のまま返し、差分は画面ごとに計算する（`src/client/host-load/host-load-store.ts`）。
