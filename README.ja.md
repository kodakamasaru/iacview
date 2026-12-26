# iacview

## これは何か

Terraform の plan（または CloudFormation・ARM・Pulumi・Wrangler のファイル）を、触って見られる構成図にする。コードが何を作るのか、つまりインターネットから届く物、処理の流れ、だれが何をできるかを、目で見て確かめるため。

出てくるのは HTML 1 つで、ダブルクリックで開ける。ネットワークには何も送らない。

図の上の「問題」の印は目安で、印が無くても、問題が無いとは限らない。

## 使い方

Node.js 22 以降で動く。

```sh
terraform plan -out=plan.out
terraform show -json plan.out > plan.json
npx @kodakamasaru/iacview plan.json .   # iacview.html を出す。「.」は Terraform のフォルダ（無くてもよい）
npx @kodakamasaru/iacview --help        # 別の plan との比較、複数のスタックなど
```

**HTML を人に渡す前に**：コードが機密と示した値（Terraform の `sensitive` など）は伏せる。ほかは読める形で残る：印の無いパスワード、長い名前やアドレスの一部になった機密の値、ARN、アカウント ID、ホスト名、フォルダを渡した時のコード片。

## 詳しくは

- [English README](README.md)
- [判定を変える・無視する `iacview.json` に書ける事](model/evaluate/config.mjs)
- [ライセンス](LICENSE)
