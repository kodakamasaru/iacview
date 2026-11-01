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
| 抽出器 | 属性の読み方、種類の定義、権限とネットワークの解決、文字列の解釈（`extract/aws/`、`extract/gcp/`） | 正本の形、式をたどる仕組み（`extract/literals.mjs`） |
| 正本 | `type`、`id`（中身を解釈しない識別子） | `role`、`variant`、`exposure`、`values`、関係 |
| 評価器 | 持たない | ルールのすべて |
| 表示器 | 種類 → 表示名・アイコン・段の表（`derive/aws/display.mjs`、`derive/gcp/display.mjs`） | 視点、枠、線 |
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

## GCP

`extract/gcp/` と `derive/gcp/` にある。`model/fixtures/gcp/` に実際の terraform plan（`plan.json`、`deep/plan.json`。google プロバイダ 6 系、ダミーのトークンで取得）を置いた。実際の GCP には接続していない。

評価器を変えずに、AWS と同じ考え方の 6 件を指摘する（`model/neutrality.test.mjs`）。読み解きの確認は `model/extract/gcp/deep.test.mjs`。

| 正本 | AWS | GCP | 読み方 |
|---|---|---|---|
| `role: network`、`subnet`、`in-vpc`、`in-subnet` | VPC、サブネット | `google_compute_network`、`subnetwork` | ノードの参照から読む。MIG はテンプレート、ノードプールはクラスタから受け継ぐ（`via`）。URL と名前の文字列も解決する |
| `role: identity`、`runs-as` | IAM ロール | サービスアカウント | 名前に `service_account` を含む属性の参照とメールアドレス |
| `grant` | ロールに付けたポリシー、管理ポリシー | `*_iam_member` / `binding` / `policy`、BigQuery の `access` | 下の表 |
| `in-firewall`、`firewall-allow` | SG | ファイアウォール | `target_tags`、`target_service_accounts` で実体に解決する。どちらも無ければネットワークの全インスタンス。送信のルールと無効のルールは読まない。送信元のタグは仮のグループ（`tag:<ネットワーク>/<タグ>`）、送信元のサービスアカウントはそのアカウントを持つ実体の集まり |
| `exposure`、`internet-access` | 経路 + SG + アドレス | 下の表 | |
| `role: entry` | ALB、CloudFront など | 転送ルール、API Gateway、Endpoints、Firebase Hosting | 転送ルールが本体で、プロキシ・URL マップ・バックエンドサービスは部品。たどってバックエンドへの線にする |
| `uses-image` | ECR | Artifact Registry | `*-docker.pkg.dev/<プロジェクト>/<リポジトリ>/` の文字列 |
| `route-table`、`route` | サブネットごとの表 | 使わない | 既定の経路は plan に現れず、`next_hop_gateway` は文字列。無ければ `Subnet` と表示する |
| `role: internet-gateway` | IGW | 使わない | リソースが無い。線は `Internet` から直接引く |

**権限:**

| 対象 | ロール | `grant.to` | `scope` |
|---|---|---|---|
| プロジェクト・フォルダ・組織 | `roles/owner`、`roles/editor` | `preset:<ロール>` | `all` |
| プロジェクト・フォルダ・組織 | ほかの定義済みロール | `preset:<ロール>` | `unknown` |
| プロジェクト・フォルダ・組織 | カスタムロール | `any:*` | 対象 `all`、操作 `listed` |
| 個別のリソース | `roles/owner`、`roles/editor` | リソース | 対象 `listed`、操作 `all` |
| 個別のリソース | ほかの定義済みロール | リソース | 対象 `listed`、操作 `unknown` |
| 個別のリソース | カスタムロール | リソース | `listed` |
| plan の中に見つからない | どれでも | `preset:<ロール>` | `unknown` |

`condition` の付いた権限の範囲は `unknown`。カスタムロールの権限は `storage:objects.get` の形にする。plan の外の主体は `principal:<member>` から出す。

**公開:**

| 実体 | `public` になる条件 | `detail.via` | 読めないとき |
|---|---|---|---|
| VM、MIG | `access_config` と `0.0.0.0/0`、または `ipv6_access_config` と `::/0` の許可がそろう。優先する拒否に隠れた許可は数えない | `network` | ネットワークが plan の外（既定のネットワークなど）、ファイアウォールポリシーがある、ルールの値が未確定なら `unknown` |
| Cloud SQL、AlloyDB | 公開 IP があり、承認済みネットワークが全開放 | `policy` | `unknown` |
| GKE | 制御プレーンの IP のエンドポイントがあり承認済みネットワークが無いか全開放、または DNS のエンドポイントが外部に開いている | `endpoint` | `unknown` |
| Cloud Run、Cloud Functions | ingress が全開放で、`allUsers` / `allAuthenticatedUsers` に権限がある | `endpoint` | `unknown` |
| 転送ルール | スキームが外部 | `network` | `unknown` |
| その他 | `allUsers` / `allAuthenticatedUsers` への IAM。バケットの公開 ACL も同じ。`public_access_prevention` で防いだバケットは除く | `policy`、`acl` | `unknown` |
| Memorystore、Filestore | 外部アドレスを持たない | | |
| App Engine | ファイアウォールを読まない | | 常に `unknown` |

**場所:** ゾーンはリージョンに丸める。マルチリージョンは `ASIA` のように大文字のまま 1 つの枠にする。VPC、サービスアカウント、Pub/Sub などのグローバルな種類は `global` の枠に置く。VPC の中のリソースは自分のリージョンの値を持つが、図では VPC の枠に入る。リソースがすべて VPC の枠に入るリージョンは枠にしない。アカウントの枠に相当するのは `project`（リソースの属性 → provider の順に読む）。

**種類:** `model/fixtures/coverage/gcp.txt` の 267 種類は、`extract/gcp/services.mjs` でノード 168、部品、除外 9 のどれかに入る（`coverage.test.mjs`）。実在は `terraform providers schema -json`（google / google-beta の 6.50 と 8.9）で確かめた。除外は、どちらの版にもリソースとして無い種類で、データソースだけのものと種類の呼び名だけのもの。

**アイコン:** `viewer/public/icons/gcp-*.svg` は Google Cloud 公式の配布物（`scripts/copy-gcp-icons.mjs`、`viewer/public/icons/NOTICE.md`）。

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

## 種類の扱い

| 区分 | 意味 | 置き場所 |
|---|---|---|
| ノード（個別の読み方あり） | 配線と権限を個別に読む | `extract/<クラウド>/catalog.mjs` |
| ノード（既定の読み方） | 書かれた参照から、置き場所と線を読む | `extract/<クラウド>/services.mjs` の `SERVICE_NODES` |
| 部品 | 本体の設定の一部。ノードにせず、関連リソースに出す | 同 `PART_TYPES` |

既定の読み方の線はラベルが `参照` で、向きは参照元 → 参照先。実行時のリクエストの向きとは限らない。読み方が分かっている配線は `CONNECTIONS` に書く。

`model/fixtures/coverage/` は Terravision の `docs/node-types.md` の種類の一覧。すべての種類がノードか部品のどちらかに入ることをテストで確かめる。GCP は、リソースとして存在しない種類を `EXCLUDED` に理由付きで置く。

## 未対応

- `extract/plan.mjs` の `TYPE_ALIASES` は AWS の種類の別名で、中立な場所に残っている
- `Public subnet` / `Private subnet` は AWS の経路の事実があるときだけ出る文言として残す
- 読めないリソースの件数は、図が空のときだけ画面に出る。AWS と混在した plan では CLI の警告だけ
- GCP のファイアウォールで、優先する拒否に隠れた許可は、`exposure` では数えないが、線としては残る
- GCP の VPC の枠の中では、サブネットのリージョンを描かない
- GCP のファイアウォールポリシーは読まない。plan にあれば VM の `exposure` を `unknown` にする
- GCP の個別の読み方が無い公開経路（Workbench の外部 IP、Dataproc、App Engine のファイアウォールなど）は `exposure` を持たないか `unknown`
