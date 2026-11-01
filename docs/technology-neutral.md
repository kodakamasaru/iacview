# 技術に依存しない構成

IaC（Terraform など）とクラウド（AWS など）を増やしても、増やすのは固有の知識だけで済むようにする。

## 考え方

- **固有の知識は層の中で分ける:** 層をまたぐ置き場所は作らない。判定は評価器、表示は表示器のまま
- **事実に解決してから渡す:** 抽出器が固有の概念を読み解き、評価器は結果だけを読む
- **同じ実体は同じ事実:** IaC が違っても同じ実体なら、同じ `type` と同じ事実にする
- **読めないことを隠さない:** 分からなければ `unknown`。「問題なし」と区別する

## 層ごとに持つもの

| 層 | 固有の知識 | 中立な部分 |
|---|---|---|
| 抽出器 | 属性の読み方、種類の定義、権限とネットワークの解決、文字列の解釈（`extract/aws/`） | 正本の形、式をたどる仕組み（`extract/literals.mjs`） |
| 正本 | `type`、`id`（中身を解釈しない識別子） | `role`、`variant`、`exposure`、`values`、関係 |
| 評価器 | 持たない | ルールのすべて |
| 表示器 | 種類 → 表示名・アイコン・段の表（`derive/aws/display.mjs`） | 視点、枠、線 |
| viewer | 持たない | `model.json` の `stage`、`icon`、`plumbing`、`role` を描く |

`biome/no-cloud-vocabulary.grit` が、評価器・表示器の共通部分・viewer で `aws_` などを書くと落とす。`<層>/aws/` だけが例外。

固有のルールが必要になったら `model/evaluate/<クラウド名>/` に置く。今は無い。

## 評価器が読む事実

| 事実 | 意味 | 解決する内容（AWS の場合） |
|---|---|---|
| `resource.role: 'entry'` | インターネットからの通信を受ける実体 | ロードバランサー、CDN、API Gateway など |
| `resource.exposure` | `public` / `private` / `unknown` | 外部アドレス、IGW への経路、SG、公開ポリシー、公開 ACL、認証なしの URL、公開エンドポイントの設定 |
| `internet-access` | 届く経路とポート | SG の許可と経路の根拠 |
| `runs-as` | 処理が使う権限の主体 | 実行ロールなど |
| `grant.detail.scope` | 対象と操作の範囲（`all` / `pattern` / `listed` / `unknown`）。絞り込まず、すべての権限を記録する | `*` と `s3:*` は `all`、`bucket/*` と `s3:Get*` は `pattern`。サービスの意味は解釈しない。管理ポリシーは `AdministratorAccess` だけ `all`、ほかは `unknown` |

`role` は実体の分類に限る。「公開してよいか」は持たせない。

`exposure` が無い種類は、ネットワークの入口を持たず、IAM で守られた API など。公開経路はリソースポリシーとして読む。全部を `unknown` にはしない。

値が未確定のポリシーは、ソースの `Principal` から読んで `basis: 'inferred'` を付ける。読めなければ `exposure: 'unknown'` にする。

## 新しいクラウドや IaC を足すとき

1. 抽出器が上の事実を作る
2. 表示器に種類の表を足す
3. 同じ状況で同じ指摘が出ることをテストで確かめる

評価器の変更は要らない。必要になったら、事実の設計を疑う。

## 表示器が読む事実

| 事実 | 意味 |
|---|---|
| `role` | `network`、`subnet`、`internet-gateway`、`nat`、`identity`、`entry` |
| `variant` | 種類の中の区別（ロードバランサーの application / network など） |
| `networkOnly` | 権限ではなく、ネットワークで届くかどうかで使える相手 |
| `values` | `name`、`cidr`、`zone`、`tier`、`label` |
| `nameHints` | 名前が重なったときに補う手がかり |
| `meta.unsupported` | 読めなかったリソースの、プロバイダごとの件数 |
| `sourceAliases` | インスタンスの ID → ソースのキー |

`id` は文字列を分解しない。分けて使う情報は抽出器が別の項目で渡す。

## GCP での確認

`model/fixtures/gcp/` に、実際の terraform plan（`main.tf`、google プロバイダ 6 系、ダミーのトークンで取得）と、それを正本の語彙にする試作の変換を置いた。実際の GCP には接続していない。

評価器と表示器の共通部分を変えずに、この正本で 6 件を正しく指摘し、図が描けた（`model/neutrality.test.mjs`）。

| 正本 | AWS | GCP（plan で確認） | 結果 |
|---|---|---|---|
| `role: network`、`subnet`、`in-vpc`、`in-subnet` | VPC、サブネット | `google_compute_network`、`subnetwork` | そのまま使える |
| `role: identity`、`runs-as` | IAM ロール | サービスアカウント（`service_account.email`） | そのまま使える |
| `grant` | ロールに付けたポリシー、管理ポリシー | `*_iam_member`。`member` をリソースへの関係に解決する。`roles/editor` などは `preset:` | そのまま使える |
| `in-firewall`、`firewall-allow` | SG | ファイアウォールの `target_tags`、`target_service_accounts`。タグの値の一致で実体に解決する | 使える。送信元のタグやサービスアカウントは、仮のグループとして表す |
| `exposure`、`internet-access` | 経路 + SG + アドレス | `access_config`、`authorized_networks`、`allUsers` | そのまま使える |
| `route-table`、`route` | サブネットごとの表 | 既定の経路は plan に現れず、`next_hop_gateway` は文字列 | 使わない。無ければ `Subnet` と表示する |
| `role: internet-gateway` | IGW | リソースが無い | 使わない。線は `Internet` から直接引く |

**図で合っていないところ:** GCP の VPC はリージョンをまたぐが、Region の枠の中に描かれる。バケットのマルチリージョンも同じ。

## 抽出器の置き場所

| 場所 | 持つもの |
|---|---|
| `extract/iac/` | IaC ごとの入口。ファイルの判別と中間形への変換 |
| `extract/terraform/` | Terraform のソースの読み取り |
| `extract/plan.mjs` | 中間形の索引と問い合わせ |
| `extract/<クラウド>/` | 種類の表と、クラウドの解釈（`cloud.mjs` が入口） |
| `extract/clouds.mjs` | 種類の頭でクラウドを選ぶ |
| `extract/links.mjs` | 読み方を個別に持たない種類の、既定の読み方 |

## 中間形

抽出器の内側の形は `terraform show -json` の部分集合にそろえる。`type` は Terraform の種類名を共通の語彙として使い、属性名も Terraform にそろえる。Terraform 以外の入口は `extract/iac/intermediate.mjs` で組み立てて渡す。こうすると、同じ実体が IaC によらず同じ事実になる。

複数のスタックは `mergeStacks` がモジュールとして 1 つにまとめる。スタックをまたぐ参照は、ID や ARN の文字列の一致で解決する。

## 入口

入力の判別は `extract/iac/load.mjs`。入口は中間形だけを作り、クラウドの解釈は `extract/<クラウド>/` のものをそのまま使う。

| 入力 | 入口 | 読むもの |
|---|---|---|
| `terraform show -json` の出力 | `iac/terraform.mjs` | plan と `.tf` のソース |
| CloudFormation のテンプレート（JSON / YAML） | `iac/cloudformation/` | テンプレート |
| SAM のテンプレート | 同上 | `sam.mjs` が展開後の種類にしてから読む |
| `cdk.out` のディレクトリか `manifest.json` | 同上 | `manifest.json` の全スタック（ステージを含む） |
| Serverless Framework のプロジェクト | 同上 | `.serverless/cloudformation-template-update-stack.json` |
| テンプレートのディレクトリ | 同上 | 直下のテンプレートの全部。ネストで読むものを除く |

### CloudFormation

| ファイル | 持つもの |
|---|---|
| `template.mjs` | JSON / YAML の読み取り、短縮形（`!Ref` など）の完全形への変換、判別、`Fn::ForEach` の展開 |
| `intrinsics.mjs` | 組み込み関数の評価。結果は値の木で、参照や未確定の値は `Expr` |
| `types.mjs` | 種類の表。CloudFormation の種類 → Terraform の種類 |
| `attributes.mjs` | 属性の既定の変換（snake_case、ブロック、タグ）と、中間形への分解 |
| `resources.mjs` | 種類ごとの属性の表と、インラインで書くものの分解 |
| `policies.mjs` | ポリシーの文書の変換 |
| `sam.mjs` | SAM の展開 |
| `stacks.mjs` | スタックの組み立て、ネスト、Export |

- **値:** `Parameters` の既定値と `Conditions` を解決する。確定する値は `values` に入れ、確定しない値は plan の `after_unknown` と同じ形にする。名前を書いたリソースの `Ref` は確定する。ARN は Terraform と同じく確定しない
- **既定値:** 書かなかったときに AWS が決める値のうち、詳細パネルが読むものは `resources.mjs` の `defaults` に持つ。Terraform の plan には値として現れるので、同じ値にする
- **インラインの分解:** S3 の公開ブロック・バージョニング・暗号化・通知、ロールの `Policies`・`ManagedPolicyArns`、ルールの `Targets`、トピックの `Subscription`、`Method` の `Integration`、ターゲットグループの `Targets` は、Terraform と同じ別のリソースにする。IGW の `VPCGatewayAttachment` は `vpc_id` に畳む
- **ポリシー:** すべて確定する文書は JSON の文字列にする。参照を含む文書は `aws_iam_policy_document` のデータソースの形にして、文ごとの参照をそのまま渡す。値が確定しなくても構造が読めるので、Terraform の plan のような文字列の推定が要らず、`basis` は `resolved` になる
- **スタックをまたぐ参照:** パラメータ、ネストの出力、`Export` は式の評価の中でたどる。別のスタックのリソースは、解決済みのアドレス（`resolved`）で渡す
- **未読:** 表に無い種類は `cloudformation_` を頭に付けて残し、`meta.unsupported` の `cloudformation` に数える。読めないネストのテンプレート（S3 の URL など）、マクロの `Transform`、対応していない SAM のイベントとポリシーは `meta.unreadModules` に出す

`--stack` で別々に読んだスタックの間では `Fn::ImportValue` が解決しない。ディレクトリか `cdk.out` を渡す。

CloudFormation と Terraform の比較は `model/extract/iac/cloudformation/cloudformation.test.mjs` で固定している。`model/fixtures/cloudformation/` のうち、`services/plan.json` は実際の terraform plan、`*.expanded.json` は aws-sam-translator の出力、`cdk*.out/` は実際の `cdk synth` の出力、`serverless/` は実際の `serverless package` の出力。ほかの YAML は手書き。

## 種類の扱い

| 区分 | 意味 | 置き場所 |
|---|---|---|
| ノード（個別の読み方あり） | 配線と権限を個別に読む | `extract/<クラウド>/catalog.mjs` |
| ノード（既定の読み方） | 書かれた参照から、置き場所と線を読む | `extract/<クラウド>/services.mjs` の `SERVICE_NODES` |
| 部品 | 本体の設定の一部。ノードにせず、関連リソースに出す | 同 `PART_TYPES` |

既定の読み方の線はラベルが `参照` で、向きは参照元 → 参照先。実行時のリクエストの向きとは限らない。読み方が分かっている配線は `CONNECTIONS` に書く。

`model/fixtures/coverage/` は Terravision の `docs/node-types.md` の種類の一覧。すべての種類がノードか部品のどちらかに入ることをテストで確かめる。

## 未対応

- `extract/plan.mjs` の `TYPE_ALIASES` は AWS の種類の別名で、中立な場所に残っている
- `Public subnet` / `Private subnet` は AWS の経路の事実があるときだけ出る文言として残す
- 読めないリソースの件数は、図が空のときだけ画面に出る。AWS と混在した plan では CLI の警告だけ
