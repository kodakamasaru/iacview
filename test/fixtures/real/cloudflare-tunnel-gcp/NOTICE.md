# 出典

`terraform/` の `.tf`、`install-tunnel.tftpl`、`terraform.tfvars` は、Cloudflare のドキュメント「Deploy Cloudflare Tunnel with Terraform（GCP）」の Terraform（v5）の例です。

- 元: https://github.com/cloudflare/cloudflare-docs/tree/fdfea8bce2d2279c4429b97e8927fe03c7201000/src/content/partials/cloudflare-one/terraform
- 著作者: Cloudflare, Inc.
- 許諾: Creative Commons Attribution 4.0 International（`LICENSE`）

変更:

- 各 `.mdx` のコードブロックをファイルに書き出した
- `data "google_compute_image"` を消し、`image` を `"ubuntu-os-cloud/ubuntu-2204-lts"` にした（GCP に接続せずに plan を作るため）
- `terraform.tfvars` の `cloudflare_token` をダミーの値にした

`plan.json` は Terraform 1.17.3、cloudflare/cloudflare 5.30.0、hashicorp/google 8.11.0、hashicorp/random 3.9.0 で、実際の Cloudflare と GCP に接続せずに作った（`terraform plan -refresh=false`、ダミーのトークン）。
