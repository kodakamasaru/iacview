# iacview

## これは何か

**AWS・Azure・Google Cloud・Cloudflare** のインフラのコードを、触って見られる構成図にする。コードが何を作るのか、つまりインターネットから届く物、処理の流れ、だれが何をできるかを、目で見て確かめるため。

| コード | 図にできるクラウド | 渡す物 |
| --- | --- | --- |
| Terraform・OpenTofu | AWS・Azure・Google Cloud・Cloudflare | plan の JSON |
| Terragrunt | AWS・Azure・Google Cloud・Cloudflare | フォルダ（unit ごとに plan の JSON） |
| Pulumi（`azure-native` など `*-native` は除く） | AWS・Azure・Google Cloud | `pulumi stack export` の出力 |
| CloudFormation・SAM・AWS CDK | AWS | テンプレート、または `cdk.out` |
| ARM・Bicep | Azure | テンプレートの JSON（`bicep build` の出力） |
| Wrangler | Cloudflare | `wrangler.toml` か `wrangler.jsonc` |

出てくるのは HTML 1 つで、ダブルクリックで開ける。ネットワークには何も送らない。図の上の「問題」の印は目安で、印が無くても、問題が無いとは限らない。

## 使い方

```sh
# Node.js 22 以降が要る
terraform plan -out=plan.out && terraform show -json plan.out > plan.json
npx @kodakamasaru/iacview plan.json .   # iacview.html を出す。「.」はコードの場所（省ける）
npx @kodakamasaru/iacview template.yaml # Terraform 以外は、上の表の「渡す物」を渡す
npx @kodakamasaru/iacview --help        # 別の plan との比較、複数のスタックなど
```

**HTML を人に渡す前に**：コードが機密と示した値（Terraform の `sensitive` など）は伏せる。ほかは読める形で残る：印の無いパスワード、長い名前やアドレスの一部になった機密の値、ARN、アカウント ID、ホスト名、フォルダを渡した時のコード片。

## 詳しくは

- [English README](README.md)
- [判定を変える・無視する `iacview.json`（命令を打つフォルダに置く）に書ける事](model/evaluate/config.mjs)
- [ライセンス](LICENSE)
