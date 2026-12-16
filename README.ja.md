# iacview

English: [README.md](README.md)

_See your infrastructure as design._

IaC から、視点を切り替えられる構成図を 1 つの HTML にします。必要なのは Node.js 22 以降だけです。

```sh
terraform show -json plan.out > plan.json
npx @kodakamasaru/iacview plan.json   # iacview.html を出す
```

出した HTML はサーバーなしで、ダブルクリックで開けます。実行時も表示時もネットワークには出ません。

```
iacview <input|-> [dir] [-o path] [--force] [--before <input>[:<dir>]] [--config path]
iacview --stack <name>=<file>[:<dir>]... [-o path] [--force] [--config path]
```

- 入力は plan の JSON のほか、CloudFormation、ARM、Pulumi、Terragrunt、Wrangler を中身から判別する
- `-` で標準入力から読む
- `tf-dir` は任意。`locals` や `dynamic` の式は plan に入らないので、渡さないときは plan の値に書かれた ID や ARN から線を引く。値が未確定で決められない線は破線の推定にするか、読めなかった件数を標準エラーに出す。正確な図には plan を取ったディレクトリを渡す。渡すとコード片が HTML に入る
- 既存のファイルは上書きしない。上書きは `--force`
- `--before` に前の時点の入力（main の plan など）を渡すと、追加・削除・変更を色分けした差分の図になる。問題の指摘は後の時点のもの

## 渡す前に

IaC が機密と示した値（Terraform の sensitive、CloudFormation の NoEcho、ARM の secureString、Pulumi の secret）を伏せます。同じ文字列が 1 語として別の場所に現れたら、そこも伏せます。

次のものは HTML に残ります。

- 印の無い値。環境変数に直書きしたパスワードも含みます。機密は sensitive などの印を付けてください
- 機密の値と同じ文字列が、名前の一部として現れるとき（`shop-prod-db` の `prod`）と、アドレスの中にあるとき
- 3 文字未満の値、sensitive な map のキー、数値の値が別の場所に現れたとき。その属性の場所では伏せます
- CloudFormation の直書き。NoEcho か、AWS プロバイダのスキーマで機密の属性だけを伏せます
- ARN、アカウント ID、ホスト名、環境変数の値。`tf-dir` を渡したときのコード片

## 判定について

図の上の「問題」の印は、IaC から読める事実をもとにした目安です。読めない値は「未評価」として分けて示しますが、問題が無いことを保証するものではありません。

## ライセンス

本体のコードは MIT License（`LICENSE`）です。同梱するアイコン・データファイル・ライブラリは、それぞれの条件に従います（`THIRD_PARTY_NOTICES.md`、`dist/THIRD_PARTY_NOTICES.txt`）。

## 開発

```sh
pnpm install
pnpm run check   # lint、テスト、ビルド
```

`iacview model <plan.json>` はモデルの JSON を標準出力に出します。ほかに `extract`、`evaluate`、`derive`、`diff` があります。
