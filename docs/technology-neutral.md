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

## 未対応

- GCP の抽出器は試作だけで、製品には入っていない。plan を渡すと、未対応のリソースとして件数を出す
- 抽出器の既存のコード（`wiring.mjs`、`network.mjs`、`iam.mjs`、`policy.mjs`、`settings.mjs`、`arn.mjs` など）は、Terraform の読み取りと AWS の解釈が分かれていない。2 つ目の実装に着手するときに分ける。新しいコードは最初から `extract/aws/` と中立な仕組みに分ける
- 表示器の種類の表はクラウドごとに選ばず、`derive/aws/display.mjs` を常に使う
- `Public subnet` / `Private subnet` は AWS の経路の事実があるときだけ出る文言として残す
- 読めないリソースの件数は、図が空のときだけ画面に出る。AWS と混在した plan では CLI の警告だけ
