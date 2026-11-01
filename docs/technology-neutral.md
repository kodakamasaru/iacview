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
| `resource.role: 'entry'` | インターネットからの通信を受ける実体 | ロードバランサー、CDN、API Gateway、AppSync、App Runner、Transfer Family など |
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
| `role` | `network`、`subnet`、`internet-gateway`、`nat`、`identity`、`entry`、`delivery` |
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

## Azure での確認

`extract/azure/` と `derive/azure/` を製品に入れた。`model/fixtures/azure/` に実際の terraform plan（`main.tf`、azurerm 5.12）を置き、評価器と表示器の共通部分を変えずに 7 件を正しく指摘し、図が描けた（`extract/azure/azure.test.mjs`）。実際の Azure には接続していない。トークンは `fake-msi.mjs` が返し、外への HTTPS を塞いで plan を取る。

| 正本 | AWS | Azure（plan で確認） | 結果 |
|---|---|---|---|
| `role: network`、`subnet`、`in-vpc`、`in-subnet` | VPC、サブネット | `azurerm_virtual_network`、`azurerm_subnet`。VM は NIC を経由する | そのまま使える |
| `role: identity`、`runs-as` | IAM ロール | ユーザー割り当て ID と `identity` ブロック。システム割り当て ID はリソースとして書かれないので、本体ごとに実体を足す（`<本体>.identity`） | そのまま使える |
| `grant` | ロールに付けたポリシー、管理ポリシー | `azurerm_role_assignment`。`scope` をリソースに解決する。サブスクリプションと管理グループは `preset:`、リソースグループは中のリソースに広げて `pattern`、読めない範囲は `unknown` | そのまま使える |
| `grant.detail.scope` | `AdministratorAccess` だけ `all` | `Owner` と `Contributor` は `all`、ほかの組み込みロールは `unknown`。独自ロールは `permissions` の操作から決める | そのまま使える |
| `in-firewall`、`firewall-allow` | SG | NSG と ASG。NIC とサブネットの両方の関連付けを読む。`Internet`・`*`・`0.0.0.0/0` は同じ CIDR にそろえ、優先度の高い拒否に覆われた許可は出さない | 使える。拒否は事実にせず、抽出器で解決する |
| `exposure`、`internet-access` | 経路 + SG + アドレス | 公開 IP + NIC とサブネットの NSG。PaaS は `public_network_access`、既定の拒否、データベースのファイアウォール規則。NSG が無ければ全ポートが通る | そのまま使える |
| `route-table`、`route` | サブネットごとの表 | 既定の経路は plan に現れない | 使わない。無ければ `Subnet` と表示する |
| `role: internet-gateway` | IGW | リソースが無い | 使わない。線は `Internet` から直接引く |

**種類の扱い:** `model/fixtures/coverage/azure.txt` の 263 種類は、ノード・部品に加えて、どの版のプロバイダにも無い 12 種類を `EXCLUDED` に理由付きで置く（確かめた版は azurerm 2.99 / 3.117 / 4.70 / 5.12）。リソースグループは部品で、枠にしない。権限の範囲を解決するときだけ読む。

**未対応:**

- `azurerm_virtual_network` の中に書いたインラインの `subnet` は枠にならない。NIC からは VNet までしか読めず、VM の `exposure` は `unknown` になる
- ロードバランサーの NAT 規則と、Azure Firewall の DNAT は `internet-access` にしない
- Key Vault のアクセスポリシーは `grant` にしない
- ユーザー定義ルートは読まない

## 抽出器の置き場所

| 場所 | 持つもの |
|---|---|
| `extract/iac/` | IaC ごとの入口。ファイルの判別と中間形への変換 |
| `extract/terraform/` | Terraform のソースの読み取り |
| `extract/plan.mjs` | 中間形の索引と問い合わせ |
| `extract/<クラウド>/` | 種類の表と、クラウドの解釈（`cloud.mjs` が入口） |
| `extract/clouds.mjs` | 種類の頭でクラウドを選ぶ |
| `extract/links.mjs` | 読み方を個別に持たない種類の、既定の読み方 |

## 入口: ARM と Bicep

`extract/iac/arm/` が ARM テンプレートの JSON を中間形にする。`$schema` が `deploymentTemplate.json` で終わるものを読む（リソースグループ、サブスクリプション、管理グループ、テナント）。

`.bicep` は `bicep build main.bicep --outfile main.json` の出力を読む。`.bicep` を渡すと手順を示すエラーにする。子プロセスを実行しないのは、plan を読むのと同じ形にそろえ、CLI とレジストリの module の解決を入口の依存にしないため。

| 場所 | 持つもの |
|---|---|
| `expressions.mjs` | 式の解釈。確定する値は定数、読めない値は `Open`。`resourceId` は `Ref`、`reference` は参照先を持つ |
| `template.mjs` | 配列とシンボリック名の `resources`、子リソース、`copy`、ネストしたデプロイ。種類の意味は知らない |
| `types.mjs` | ARM の種類 → Terraform の種類。`kind` や属性で分かれるものは関数 |
| `attributes.mjs` | 属性の読み替え。既定は camelCase → snake_case で、合わないものだけ表に書く |
| `resources.mjs` | 分解と、ID からアドレスへの解決 |
| `roles.mjs` | 組み込みロールの GUID → 名前。Microsoft の built-in-roles の全件 |

**分解:** ARM で本体に書かれ、Terraform で別のリソースになるものは、Terraform と同じリソースにする。本体に書いても子リソースで書いても、同じ事実になる。

| ARM | 中間形 |
|---|---|
| VNet の `subnets` | `azurerm_subnet` |
| NSG の `securityRules` | `azurerm_network_security_rule` |
| ロードバランサーの `backendAddressPools` | `azurerm_lb_backend_address_pool` |
| サブネットの `networkSecurityGroup`、`natGateway`、`routeTable` | それぞれの関連付け |
| NIC の `networkSecurityGroup`、プール、ASG | それぞれの関連付け |
| NAT Gateway の `publicIpAddresses` | 関連付け |
| AKS の 2 つ目以降の `agentPoolProfiles` | `azurerm_kubernetes_cluster_node_pool` |
| `Microsoft.Web/sites/config` | 本体の `site_config` と `app_settings` |

**既定値の違い:** ARM には provider の既定値が入らない。

| 属性 | 書かれていないときの扱い |
|---|---|
| `publicNetworkAccess` | schema に公開の属性がある種類は開いている。azurerm 5.12 の schema で種類を確かめた |
| `allowBlobPublicAccess` | 許可しない。REST API の説明どおりで、Terraform の既定（許可）とは逆 |
| コンテナグループの `ipAddress` | 公開 IP なし。Terraform の既定（Public）とは逆 |

**読めないもの:**

- 値: `resourceGroup().location`、既定値の無い `parameters`、`@secure()` の値、`uniqueString`、`guid` は未確定。パラメータの既定値は定数として読む
- 名前が式のリソース: 同じ式の ID で指せる。値は未確定で、表示は読める部分だけ
- リソースグループの名前: 指定の無いデプロイでは読めないので、デプロイ先を 1 つの実体にする
- テンプレートの外の実体: Terraform のデータソースと同じ形で残す
- 件数の読めない `copy`、条件の読めないリソース、`templateLink`: `meta.unreadModules` に残す
- 表に無い種類: `arm_` を付けて残し、`meta.unsupported` の `arm` の件数に出す
- `dependsOn`: 順番の指定なので配線にしない

**確認:** `model/fixtures/arm/` の `.bicep` を CLI 0.48.1 で build した実出力を置いた。`main.json` と `modular/main.json` は `model/fixtures/azure/main.tf` と同じ構成で、Terraform の plan と指摘・公開の状態・実体が一致する（`extract/iac/arm/arm.test.mjs`）。`paas.json` は既定値と PaaS の読み方を確かめる。実際の Azure にはデプロイしていない。

**Terraform との差:** Bicep の `storage.name` は build で文字列になり、ARM に参照が残らない。`dependsOn` は読まないので、`app_settings` に名前で書いた線 1 本が出ない。

**未対応:**

- パラメータファイル（`*.parameters.json`、`.bicepparam`）
- コメント付きの JSON
- `templateLink` の外部テンプレート
- VM の中に書いた NIC（`networkInterfaceConfigurations`）。VM の `exposure` は `unknown`
- サブスクリプションの ID は読めないので、`account` は付かない

## 中間形

抽出器の内側の形は `terraform show -json` の部分集合にそろえる。`type` は Terraform の種類名を共通の語彙として使い、属性名も Terraform にそろえる。Terraform 以外の入口は `extract/iac/intermediate.mjs` で組み立てて渡す。こうすると、同じ実体が IaC によらず同じ事実になる。

複数のスタックは `mergeStacks` がモジュールとして 1 つにまとめる。スタックをまたぐ参照は、ID や ARN の文字列の一致で解決する。

## 種類の扱い

| 区分 | 意味 | 置き場所 |
|---|---|---|
| ノード（個別の読み方あり） | 配線と権限を個別に読む | `extract/<クラウド>/catalog.mjs` |
| ノード（既定の読み方） | 書かれた参照から、置き場所と線を読む | `extract/<クラウド>/services.mjs` の `SERVICE_NODES` |
| 部品 | 本体の設定の一部。ノードにせず、関連リソースに出す | 同 `PART_TYPES` |

既定の読み方の線はラベルが `参照` で、向きは参照元 → 参照先。実行時のリクエストの向きとは限らない。読み方が分かっている配線は `CONNECTIONS` に書く。

分け方は「単独でサービスの実体として語れるか」だけで決める。association、attachment、rule、policy、stage、method、version、subscription のように本体があって初めて意味を持つものは部品。ロググループも書き込む処理の付属物として部品にする。

`model/fixtures/coverage/` は Terravision の `docs/node-types.md` の種類の一覧。すべての種類がノードか部品に入るか、`aws-exclusions.json` の別名か理由付きの除外に入ることをテストで確かめる（`extract/aws/coverage.test.mjs`）。別名はアイコン用の仮の名前と実在の種類の対応、除外は枠やプロバイダに無い種類。

### 配線の表

`CONNECTIONS` の `from` と `to` は `type` のリソースの属性。`'self'` はそのリソース自身、`'a>b'` は `a` が指すリソースの `b` の属性、`'*'` はそのリソースの参照のすべて。部品の先の本体につなぐときに使う。表に書いた組には参照の線を引かない。

### 運用の種類

監視、バックアップ、統制、費用、証明書、パラメータは、実行時のリクエストが通らない。抽出器は `offPath` にし、表示器は `category: 'operations'` にする。索引の「運用」に出て、NW と処理フローには置かない。権限の視点には、許可の事実として出る。

## 未対応

- `extract/plan.mjs` の `TYPE_ALIASES` は AWS の種類の別名で、中立な場所に残っている
- `Public subnet` / `Private subnet` は AWS の経路の事実があるときだけ出る文言として残す
- 読めないリソースの件数は、図が空のときだけ画面に出る。AWS と混在した plan では CLI の警告だけ
