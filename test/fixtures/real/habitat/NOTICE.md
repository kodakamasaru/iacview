# 出典

`cloudflare/terraform/` の `.tf` と `cloudflare/workers/` の `wrangler.jsonc` は、Habitat のリポジトリの Cloudflare の構成です。Terraform がカスタムドメイン・ルート・DNS・D1 を持ち、Worker 本体は Wrangler で出す、という分け方をしています。

- 元: https://github.com/habitat-network/habitat/tree/b97df5b19676d3b4d62e35c455448d82fef64258
  - `terraform/cloudflare/main.tf`、`dns.tf`、`redirects.tf` → `cloudflare/terraform/`
  - `typescript/apps/app/wrangler.jsonc` → `cloudflare/workers/app/`
  - `typescript/apps/brain/wrangler.jsonc` → `cloudflare/workers/brain/`
  - `api-docs/wrangler.jsonc` → `cloudflare/workers/api-docs/`
- 著作者: Habitat のリポジトリの作者
- 許諾: Apache License 2.0（`LICENSE`）

変更:

- `.tf` から `import` ブロックと `backend "gcs"` を消した（実際のアカウントと状態に接続せずに plan を作るため）
- `wrangler.jsonc` は変更していない

`plan.json` は Terraform 1.17.3、cloudflare/cloudflare 5.30.0 で、実際の Cloudflare に接続せずに作った（`terraform plan -refresh=false`、ダミーのトークン）。`cloudflare_ruleset` はプロバイダが plan のときに API へ検証を送るので、`CLOUDFLARE_BASE_URL` を手元の偽の API に向けた。偽の API は送られた値をそのまま返すだけで、plan の値には入らない。
