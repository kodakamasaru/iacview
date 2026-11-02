# infralens

IaC から、視点を切り替えられる構成図を 1 つの HTML にします。必要なのは Node.js 22 以降だけです。

```sh
terraform show -json plan.out > plan.json
npx infralens plan.json        # infralens.html を出す
```

出した HTML はサーバーなしで、ダブルクリックで開けます。実行時も表示時もネットワークには出ません。

```
infralens <input|-> [dir] [-o path] [--force] [--stack <name>=<file>[:<dir>]] [--config path]
```

- 入力は plan の JSON のほか、CloudFormation、ARM、Pulumi、Terragrunt を中身から判別する
- `-` で標準入力から読む
- `tf-dir` は任意。`locals` や `dynamic` の式は plan に入らないので、渡さないときは plan の値に書かれた ID や ARN から線を引く。値が未確定で決められない線は破線の推定にするか、読めなかった件数を標準エラーに出す。正確な図には plan を取ったディレクトリを渡す。渡すとコード片が HTML に入る
- 既存のファイルは上書きしない。上書きは `--force`

## 渡す前に

plan で sensitive の値は伏せます。sensitive でない設定値（ARN、アカウント ID、ホスト名、環境変数の値、`tf-dir` のコード片）は HTML に残るので、渡す相手に合わせて確かめてください。

sensitive の値は、次の場所には残ることがあります。

- リソースのブロック名（`for_each` の添字は伏せます）。Pulumi の論理名も同じです
- sensitive な map のキーと、数値の値が別の属性に書かれたとき。3 文字未満の値が別の属性に書かれたとき

## 開発

```sh
npm ci
npm run check   # lint、テスト、ビルド
```

`infralens model <plan.json>` はモデルの JSON を標準出力に出します。ほかに `extract`、`evaluate`、`derive`、`diff` があります。
