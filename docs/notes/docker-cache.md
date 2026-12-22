# Docker のビルドキャッシュ

- `docker system df` は全イメージとボリュームの容量も数え、`docker builder prune` は量に応じて数分かかることがある。Bun は通信のない接続を既定の10秒で切るため、この2つの要求だけは時間制限を延ばすか外す（`src/server/app.tsx`）。
- `docker system df` の `Reclaimable` は、イメージと共有しているキャッシュを含まない。`0B` でも壊れたキャッシュが残っていることがあるため、`0B` を理由に削除を無効にしない（`src/client/settings/docker-cache.tsx`）。
