# 技術に依存しない構成

IaC（Terraform など）とクラウド（AWS など）を増やしても、増やすのは固有の知識だけで済むようにする。

## 考え方

- **固有の知識は 1 つのフォルダに集める:** クラウド 1 つは `clouds/<クラウド名>/`、IaC 1 つは `iac/<IaC 名>/`。中の `extract/` は抽出器、`display/` は表示器の層で、互いに読めない（`biome/config.json`）。判定は評価器だけに置く
- **事実に解決してから渡す:** 抽出器が固有の概念を読み解き、評価器は結果だけを読む
- **同じ実体は同じ事実:** IaC が違っても同じ実体なら、同じ `type` と同じ事実にする
- **読めないことを隠さない:** 分からなければ `unknown`。「問題なし」と区別する

## 層ごとに持つもの

| 層 | 固有の知識 | 中立な部分 |
|---|---|---|
| 抽出器 | 属性の読み方、種類の定義、権限とネットワークの解決、文字列の解釈（`clouds/<クラウド名>/extract/`） | 式をたどる仕組み（`model/extract/relations/literals.mjs`） |
| 正本 | `type`、`id`（中身を解釈しない識別子） | `role`、`variant`、`exposure`、`values`、関係。形と語彙は `model/schema.mjs` |
| 評価器 | 持たない | ルールのすべて |
| 表示器 | 種類 → 表示名・アイコン・段の表（`clouds/aws/display/display.mjs`、`clouds/gcp/display/display.mjs`） | 視点、枠、線 |
| viewer | 持たない | `model.json` の `stage`、`icon`、`plumbing`、`role` を描く |

層の共通部分に固有の語を残さない。`scripts/lint/neutral-vocabulary.test.mjs` が、コード・コメント・画面の文言を検査する。固有の語を書けるのは `clouds/`、`iac/` と、それを読む import だけ。`biome/no-cloud-vocabulary.grit` は、種類名と固有の語を文字列で書くと落とす。

アイコンのファイルは `<クラウド名>-<名前>.svg`。枠などリソースではないノードのアイコンは、`clouds/<クラウド名>/display/display.mjs` の `frameIcons` が、ノードの持ち主のクラウドの分を決める。

**どのクラウドの表で読むか:** 名前の形ではなく、持ち主のリソースの種類で決める。権限の操作の読み方（読み取り、書き込み、基本の実行権限）は権限の持ち主（ロールなど）、主体の呼び方とアイコンはその関係を書いたリソース（ポリシーや IAM の割り当て）のクラウドの表を使う。表が無いクラウドの操作は線にせず、どのクラウドでもない種類は中立の呼び方にする（アイコンなし）。AWS を既定にしない。

**設定の一覧:** 詳細パネルの「運用で見たい設定値」は、何を読むかと呼び方を `clouds/<クラウド名>/extract/types/settings.mjs` が持つ。関連リソースやソースまで読んで値を組み立てるので、抽出器に置く。値を文字にする規則（未確定、有効・無効、配列）はどのクラウドでも同じで、`model/extract/settings.mjs` に置く。

固有のルールは無い。

## 評価器が読む事実

| 事実 | 意味 | 解決する内容（AWS の場合） |
|---|---|---|
| `resource.role: 'entry'` | インターネットからの通信を受ける実体 | ロードバランサー、CDN、API Gateway、AppSync、App Runner、Transfer Family など |
| `resource.exposure` | `public` / `private` / `unknown` | 外部アドレス、IGW への経路、SG、公開ポリシー、公開 ACL、認証なしの URL、公開エンドポイントの設定 |
| `internet-access` | 届く経路とポート | SG の許可と経路の根拠 |
| `deny` | 許可を打ち消すかもしれない Deny | AWS のポリシーの Deny の文。条件付きがあるので許可は消さず、効くかもしれない許可の `detail.denies` に添える。どの許可に効くかの照合はクラウドの知識なので抽出器が解決する。`excludedTargets` と `excludedActions` は NotResource と NotAction で除く対象。ソースの文字列にしかない Deny は `unread`。特定の相手への Deny は `partial` |
| `egress-blocked` | 受信は許可されているのに、送信で届かない組 | AWS は SG が付いているものの和で効くので、送信元のすべての SG のルールを読めていて、宛先のどの SG にも CIDR にも開いていないときだけ。CIDR は相手のサブネットの範囲と比べ、重ならないと分かるものだけ外す。ルールの無い plan の SG は閉じている（作るときに既定の全許可が取り除かれる。CloudFormation は `SecurityGroupEgress` を書かなければ全許可が残る）。Azure と GCP は既定で通るので、ルールの組（NSG、インスタンス）のどれかに全宛先の拒否があり、それより優先する許可が無いときだけ。拒否の CIDR は相手のサブネットをすべて含むときだけ当たるとする。Azure の宛先の `Internet` は VNet の外だけを指す。読めないルールや plan の外の SG があって言い切れない組は `detail.unread` を付けて出し、評価器は未評価にする |
| `unguarded-entry` | 認証の入口で守っている対象に、認証を通らない入口からも届く。`detail.hosts` は認証を通らない入口の名前。認証の入口の範囲が読めないものは `detail.unread` を付け、評価器は未評価にする | AWS にはまだ無い。Cloudflare は Access アプリケーションのホスト名で守る Worker・Pages・Tunnel に、どのアプリケーションにも当たらないホスト名がある組 |
| `runs-as` | 処理が使う権限の主体 | 実行ロールなど |
| `resource.identity: 'unknown'` | 権限の主体を書いているが読めない。評価器は権限のルールを未評価にする | ロールの属性、ECS のタスク定義、インスタンスプロファイルの参照がソース無しで解決できない |
| `grant.detail.scope` | 対象と操作の範囲（`all` / `pattern` / `listed` / `unknown`）。絞り込まず、すべての権限を記録する | `*` と `s3:*` は `all`、`bucket/*` と `s3:Get*` は `pattern`。サービスの意味は解釈しない。管理ポリシーは `AdministratorAccess` だけ `all`、ほかは `unknown`。名前で書いた権限の中身を解釈しない `unknown` と違い、ポリシーの値が読めない、plan の外の顧客管理ポリシーなど入力から読めないものには `detail.unread` を付け、評価器は使う処理を未評価にする |
| `grant.to` | リソースの ID、`any:*`（すべての対象）、`preset:<名前>`（定義済みの権限のまとまり）、`external:<値>`（書かれた対象のうち、入力のどのリソースにも合わないもの）。`external:` の値は書かれたままで、解釈は抽出器の中に閉じる。図の線にしない | ポリシーの `Resource` の ARN が plan の中のノードに合わないと `external:<ARN>`。範囲は同じ規則で `pattern` / `listed` |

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
| `trustedBy` | 権限の主体を使える相手。主体の種類にだけある |
| `variant` | 種類の中の区別（ロードバランサーの application / network など） |
| `networkOnly` | 権限ではなく、ネットワークで届くかどうかで使える相手 |
| `values` | `name`、`cidr`、`zone`、`label` |
| `nameHints` | 名前が重なったときに補う手がかり |
| `meta.unsupported` | 読めなかったリソースの、種類ごとの件数 |
| `sourceAliases` | インスタンスの ID → ソースのキー |
| `exposure`、`internet-access` | どこからでもの通信許可を、NW 視点でインターネットからの線にするか。ファイアウォールを通って届く（`internet-access` の `via` が `network` か `endpoint`）か、届くか決まらない（`unknown`、決めていない種類）なら線、それ以外はネットワークの中からの注記 |
| `flow` | IaC に書かれた配線。向きはリクエストかメッセージの進む向き。キューを取りに行く（poll、イベントソース）はキュー → 取りに行く側、認証情報の取得は使う側 → シークレット |
| `flow` の `detail.ports` | 転送に使うポート（通信許可と同じ形）。同じ向きで許可とちょうど同じなら、許可の線を流れの線にまとめる |
| `firewall-egress` | 送信のルール。`from` はルールを 1 組として評価する単位（NSG、インスタンスなど）で、組ごとに独立に効き、どれか 1 組の拒否で止まる。`to` が CIDR なら宛先の範囲、ファイアウォールならそのメンバーへの宛先。`detail` は `access`（`allow` / `deny`）、`priority`（小さいほど優先）、`ports`、`wide`（宛先がすべて）、`cidr`、`sources`（当たる実体をファイアウォールで絞ったもの）、`sourceCidrs`（CIDR で絞ったもの）、`outside`（宛先がネットワークの外だけ）、`unread`（読めないルール）。既定で送信が通るクラウドは `model/extract/network/egress.mjs` の `egressRule` で作り、同じファイルが `egress-blocked` に解決する。AWS は許可だけで、`access` と `priority` を持たない |

**サブネットの枠:** 経路の事実があるネットワークでは、経路の行き先の役割（インターネットの出入口、NAT、どちらも無い）が同じサブネットを 1 つの枠にまとめ、枠の名前もそこから決める。タグと名前は使わない。経路の事実が無いネットワークは、サブネットごとの枠で、名前を表示に使う。

`id` は文字列を分解しない。分けて使う情報は抽出器が別の項目で渡す。リソースではない端点（`any:*`、`cidr:`、`principal:`、`preset:`、`external:`）の形は `model/schema.mjs` だけが解釈する。図にだけあるノードの ID は `model/derive/nodes/ids.mjs`。

プロトコルは `all` にそろえる（AWS の `-1`、Azure の `*`）。抽出器が読み替え、後段はクラウドの書き方を知らない。

## GCP

`clouds/gcp/extract/` と `clouds/gcp/display/` にある。`clouds/gcp/test/fixtures/` に実際の terraform plan（`plan.json`、`deep/plan.json`。google プロバイダ 6 系、ダミーのトークンで取得）を置いた。実際の GCP には接続していない。

評価器を変えずに、AWS と同じ考え方の 6 件を指摘する（`model/evaluate/test/neutrality.test.mjs`）。読み解きの確認は `clouds/gcp/test/deep.test.mjs`。

| 正本 | AWS | GCP | 読み方 |
|---|---|---|---|
| `role: network`、`subnet`、`in-network`、`in-subnet` | VPC、サブネット | `google_compute_network`、`subnetwork` | ノードの参照から読む。MIG はテンプレート、ノードプールはクラスタから受け継ぐ（`via`）。URL と名前の文字列も解決する |
| `role: identity`、`runs-as` | IAM ロール | サービスアカウント | 名前に `service_account` を含む属性の参照とメールアドレス |
| `grant` | ロールに付けたポリシー、管理ポリシー | `*_iam_member` / `binding` / `policy`、BigQuery の `access` | 下の表 |
| `in-firewall`、`firewall-allow` | SG | ファイアウォール | `target_tags`、`target_service_accounts` で実体に解決する。どちらも無ければネットワークの全インスタンス。無効のルールは読まない。送信元のタグはスキーマのラベルで選んだ集まり（`labeled:<ネットワーク>/<タグ>`）、送信元のサービスアカウントはそのアカウントを持つ実体の集まり |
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

`condition` の付いた権限の範囲は `unknown`。カスタムロールの権限は `storage:objects.get` の形にする。plan の外の主体は `principal:<member>` から出す。メールアドレスとパスはプロジェクトまで比べ、アカウントのプロジェクトが読めなければ `basis: 'inferred'`。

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

**種類:** `clouds/gcp/test/coverage/gcp.txt` の 267 種類は、`clouds/gcp/extract/types/services.mjs` でノード 168、部品、除外 9 のどれかに入る（`coverage.test.mjs`）。実在は `terraform providers schema -json`（google / google-beta の 6.50 と 8.9）で確かめた。除外は、どちらの版にもリソースとして無い種類で、データソースだけのものと種類の呼び名だけのもの。

**アイコン:** `clouds/gcp/icons/<名前>/gcp-<名前>.svg` は Google Cloud 公式の配布物（`clouds/gcp/scripts/icons.mjs`、`viewer/icons/NOTICE.md`）。

## Cloudflare

`clouds/cloudflare/extract/` と `clouds/cloudflare/display/` にある。cloudflare/cloudflare プロバイダ 5 系の種類名だけを読む（4 系の `cloudflare_record` などは未対応）。実例は `test/fixtures/real/cloudflare-tunnel-gcp/`（Cloudflare のドキュメントの Tunnel と GCP の VM の例）。

評価器を変えずに、Workers と Zero Trust の構成に同じ考え方の指摘を出す（`clouds/cloudflare/test/`）。

| 正本 | AWS | Cloudflare | 読み方 |
|---|---|---|---|
| `role: entry` | ALB、CloudFront など | ゾーン、ロードバランサー、Spectrum、Pages、Tunnel、Access アプリケーション、カスタムホスト名など | 種類で決める |
| `flow` | 参照と配線の表 | ルート・カスタムドメイン（ゾーン → Worker・Pages・R2）、バインディング（Worker → KV・R2・D1・Queue・ほかの Worker など）、キューの消費者、R2 のイベント通知、Tunnel の転送とプライベートネットワーク、DNS レコード（ゾーン → 内容が指すもの）、ロードバランサーのプール、Spectrum の宛先（Worker・仮想ネットワーク）、AI Search → AI Gateway、Pipelines のシンク → R2、VPC サービスの宛先、インフラのターゲットの仮想ネットワーク、MCP ポータル → MCP サーバー、Tunnel → 仮想ネットワーク → インフラのターゲット、Cron Trigger → Worker（定期実行）。DNS レコードの内容が `<プロジェクト>.pages.dev`・`<Worker>.<サブドメイン>.workers.dev`・`<Tunnel の ID>.cfargotunnel.com` なら、そのプロジェクト・Worker・Tunnel（`basis: 'inferred'`。pages.dev の名前は使われていると別の名前になる） | バインディングやルートに名前や ID の文字列を書いたものは、plan の中の同じ名前・ID のリソースに解決する。ID で見つけたものは `basis: 'inferred'` |
| `flow`（Access） | | Access アプリケーション → 同じホスト名を受ける Tunnel・Worker・Pages・R2 | アプリケーションの `domain`、`self_hosted_domains`、`destinations` と、Tunnel の `ingress` とホスト名のルートの `hostname`、Worker のカスタムドメインとルート、Pages と R2 のカスタムドメインを比べる。ワイルドカードで合ったものは `basis: 'inferred'` |
| `grant` | ロールに付けたポリシー | Access ポリシー、API トークン、アカウントのメンバー | 下の表 |
| `exposure`、`internet-access` | 経路 + SG + アドレス | 下の表 | |

**権限:**

| 主体 | `grant.to` | `scope` |
|---|---|---|
| Access ポリシーの `include`（`principal:email:<アドレス>`、`principal:everyone` など。Access グループとサービストークンは plan の中のノード） | Access アプリケーション | `listed`。`require` か `exclude` があれば `conditional`。読めない `include` は `principal:unread` から `detail.unread` |
| Access グループの `include`（書き方はポリシーと同じ） | Access グループ | `listed`、操作は `member`。`require` か `exclude` があれば `conditional` |
| API トークン、アカウントのトークン | `resources` のキーが `*` なら `any:*`（`all`）、plan の中のゾーンの ID ならそのゾーン（`listed`）、ほかは `preset:<キー>`（`unknown`） | 操作は `unknown`（権限グループの ID の意味は解釈しない） |
| アカウントのメンバー（`principal:email:<アドレス>`） | `preset:<ロールの ID>` | `unknown` |

**公開:**

| 実体 | `public` になる条件 | 読めないとき |
|---|---|---|
| 入口の種類（Tunnel を除く） | 常に。HTTP の種類は 80 と 443、ほかは全ポート。Pages は `<名前>.pages.dev` とプレビューの `*.<名前>.pages.dev` の両方を Access アプリケーションのホスト名が覆うときだけ `private`（カスタムドメインを守っても pages.dev は残る） | |
| Worker | workers.dev が有効（`cloudflare_worker` の `subdomain.enabled`、`cloudflare_workers_script_subdomain` の `enabled`） | 書いていなければ `unknown` |
| R2 | 有効な `cloudflare_r2_managed_domain`（r2.dev）がある。カスタムドメインはゾーンを通るので、ゾーン → バケットの線にする | `enabled` が未確定なら `unknown` |
| Tunnel、WARP Connector、KV、D1、Queue、Hyperdrive、Workflow、Secrets Store | 外から届くアドレスを持たない | |

**認証の抜け（`unguarded-entry`）:** Access アプリケーションのホスト名で一部を守っている Worker・Pages・R2・Tunnel について、ルート・カスタムドメイン・Tunnel の `ingress`・ホスト名のルートのホスト名のうち、どのアプリケーションにも当たらないものを `detail.hosts` に挙げる。pages.dev は上の公開で扱い、ここには入れない。

**場所:** リージョンは持たず、すべて「グローバル」の枠に置く。アカウントの枠は `account_id`（`account.id`）、無ければ参照したゾーンのアカウント、plan に 1 つしか無ければそれ。機密の変数で渡した `account_id` は読まない。

**読み込んだリソース:** `data` のゾーン・KV・D1・R2・Queue・Worker はノードにする（別の場所で作ったものを指すことが多く、線の端になる）。同じアカウントで、同じ名前か ID の作るもの（`managed`）が入力にあればそちらに、無ければ先に読んだ同じ `data` にまとめる。まとめなかった `data` は、名前・ID で探す宛先の候補にもなる。比べる属性は `clouds/cloudflare/extract/types/catalog.mjs` の `READ_IDENTITIES`。

**名前の解決:** バインディングやルートに書いた名前・ID は、同じスタックの中を先に探す。見つからなければ、同じアカウント（どちらかのアカウントが読めないときを含む）のほかのスタックを探し、見つけたものは `basis: 'inferred'`（`value-in-attribute`）にする。Cloudflare のバケット・キュー・Worker・ゾーンの名前はアカウントの中で一意なので、「名前の文字列はスタックの中でだけ解決する」の例外にしている。どこにも無い宛先は、合成したノード（`outsideInput`）にして、線を失わない。ID で探す宛先（KV、D1、Hyperdrive）の合成したノードは、バインディングの名前で呼ぶ。ルートのパターンとカスタムドメインのホスト名は、入力の中のゾーンのうち、名前が後ろに一致する最も長いものに結ぶ。ゾーンが読めず（ID が未確定か無い）、入力にも合うゾーンが無ければ、ホスト名で呼ぶゾーンを合成して `basis: 'inferred'` で結ぶ。ゾーンの ID を直書きしたものは、その ID のゾーンを合成する。Pages の `deployment_configs`（本番とプレビュー）のバインディングも、Worker と同じに名前・ID で探す。

**Wrangler:** `iac/wrangler/` が設定を中間形の v5 の種類にする。Worker（`cloudflare_workers_script`、バインディングは v5 の形）、workers.dev（`cloudflare_workers_script_subdomain`）、ルート（`cloudflare_workers_route`、`custom_domain = true` なら `cloudflare_workers_custom_domain`）、Cron、キューの消費者、`script_name` の無い Workflow。ゾーンは `zone_name` か `zone_id` を `data "cloudflare_zone"` にする。仕様は https://developers.cloudflare.com/workers/wrangler/configuration/ 。

| 設定 | 読み方 |
|---|---|
| `[env.<名前>]` | 別の Worker（`<name>-<環境>`、`name` があればそれ）。受け継ぐキーは上から受け継ぎ、バインディングと `vars` などは受け継がない |
| `workers_dev` | 書いていなければ、ルートが無いときだけ有効 |
| ID を書いていないバインディング | デプロイで作られる（自動の準備）。KV と D1 は `data` の読み込みにし、名前は D1 の `database_name`、無ければ `<Worker の名前>-<バインディングの名前を小文字にし _ を - にしたもの>`（https://github.com/cloudflare/workers-sdk/blob/4bdaacb4b8dd9ed85df1b3b2ff3653758be82178/packages/wrangler/src/deployment-bundle/auto-provisioned-name.ts ）。R2・ディスパッチ名前空間・AI Search は同じ名前を書いたものとして探す |
| D1 の `database_name` | ID があっても、名前と ID の `data` の読み込みにする。どちらかが合えば、ほかの設定・スタックの同じデータベースにまとまる |
| `pages_build_output_dir` | Pages の設定。`cloudflare_pages_project` の `deployment_configs` にする。本番は `[env.production]`、プレビューは `[env.preview]`、無ければ上の設定。環境でバインディングを 1 つでも書けば、上のバインディングは受け継がない |
| `vars` | 平文の値は図の名前に出さない |

Terraform と組み合わせるときは `--stack tf=plan.json --stack workers=wrangler.toml` のようにスタックを分ける。実例は `test/fixtures/real/cloudflare-templates/`（Cloudflare の Workers のテンプレート。plan は無く、ディレクトリをそのまま渡す）と `test/fixtures/real/habitat/`（Terraform がカスタムドメイン・ルート・D1 を持ち、Worker は Wrangler で出す公開リポジトリ）。実例や見本のディレクトリに `iac/terraform/` と `workers/` があれば、テストはそれぞれを別のスタックとして渡す。plan に無いゾーンを ID だけで指すときは、同じゾーン ID のホスト名に共通する末尾でゾーンを名付ける。Pages の Durable Objects のバインディングは `script_name` が必須で、その名前の Worker の読み込み（`data "cloudflare_workers_script"`）に結ぶ。同じ名前の Worker が入力にあればそちらにまとめる。

**ほかを指す属性:** AWS・Azure・GCP も同じ表を持つ（`<クラウド>-references.txt` と `.json`）。Cloudflare の `cloudflare-references.txt` は、プロバイダのスキーマのうち、ほかのリソースを指す形の名前（`*_id`、`*_name` など）の属性の一覧（`node scripts/references/reference-candidates.mjs cloudflare <スキーマ>` で作る）。`clouds/<クラウド>/test/` の `references.test.mjs` が、それぞれに参照を入れた plan を入口に渡し、線になるか、汎用の「参照」の線だけか、詳細に付くだけか、何もしないかを確かめる。線にならない属性は `cloudflare-references.json` に理由とともに書き、`未対応` が線にすべきで、まだしていないものの一覧になる。理由は検査が中身を確かめ、確かめられない理由（「詳細」）は置かない。`ノードでない` は自分か指す先がノードでないこと、`所属` は指す先が置き場所（network、subnet）かノードでないこと、`組` と `先を指定` は表の 3 つめに書いた相手や先を入れた plan で、その属性が関係を変えることを確かめる。名前から指す先を推せない（属性の名前の語幹で終わる種類が無い）ときは、`ノードでない` と `所属` も 3 つめに `先` を書かないと落ち、リソースでないもの（AZ、アカウント ID）は `先: null` と書く。線になる属性は、関係の種類・ラベル・指す先の種類を `<クラウド>-reference-lines.txt` に記録し、規則が別の種類に当たり始めると差分で分かる（`node scripts/references/reference-lines.mjs <クラウド>` で書き直す）。名前の文字列で照合する関係（ホスト名など）はこの検査の外で、構成の見本で確かめる。

**種類:** `clouds/cloudflare/test/coverage/cloudflare.txt` の 292 種類は、`clouds/cloudflare/extract/types/services.mjs` でノード 74、部品 218 のどれかに入る（`clouds/cloudflare/test/coverage.test.mjs`）。一覧と機密の属性の表は `clouds/cloudflare/scripts/provider-tables.mjs` が `terraform providers schema -json` から作る。

## Azure での確認

`clouds/azure/extract/` と `clouds/azure/display/` を製品に入れた。`clouds/azure/test/fixtures/` に実際の terraform plan（`main.tf`、azurerm 5.12）を置き、評価器と表示器の共通部分を変えずに 7 件を正しく指摘し、図が描けた（`clouds/azure/test/azure.test.mjs`）。実際の Azure には接続していない。トークンは `fake-msi.mjs` が返し、外への HTTPS を塞いで plan を取る（`HTTPS_PROXY=http://127.0.0.1:9 terraform plan -refresh=false`）。

| 正本 | AWS | Azure（plan で確認） | 結果 |
|---|---|---|---|
| `role: network`、`subnet`、`in-network`、`in-subnet` | VPC、サブネット | `azurerm_virtual_network`、`azurerm_subnet`。VM は NIC を経由する | そのまま使える |
| `role: identity`、`runs-as` | IAM ロール | ユーザー割り当て ID と `identity` ブロック。システム割り当て ID はリソースとして書かれないので、本体ごとに実体を足す（`<本体>.identity`） | そのまま使える |
| `grant` | ロールに付けたポリシー、管理ポリシー | `azurerm_role_assignment`。`scope` をリソースに解決する。サブスクリプションと管理グループは `preset:`、リソースグループは中のリソースに広げて `pattern`、読めない範囲は `unknown`。文字列の ID は名前、リソースグループ、種類まで比べ、種類が 1 つに決まらなければ `basis: 'inferred'` | そのまま使える |
| `grant.detail.scope` | `AdministratorAccess` だけ `all` | `Owner` と `Contributor` は `all`、ほかの組み込みロールは `unknown`。独自ロールは `permissions` の操作から決める | そのまま使える |
| `in-firewall`、`firewall-allow` | SG | NSG と ASG。NIC とサブネットの両方の関連付けを読む。`Internet`・`*`・`0.0.0.0/0` は同じ CIDR にそろえ、優先度の高い拒否に覆われた許可は出さない | 使える。拒否は事実にせず、抽出器で解決する |
| `exposure`、`internet-access` | 経路 + SG + アドレス | 公開 IP のある NIC ごとに、その NIC とサブネットの NSG で読み、どれかが届けば公開。スケールセットも NIC のブロックごと。PaaS は `public_network_access`、既定の拒否、データベースのファイアウォール規則。NSG が無ければ全ポートが通る。NSG とファイアウォールの規則の値が未確定、入口の公開 IP が plan の外なら `unknown` | そのまま使える |
| `route-table`、`route` | サブネットごとの表 | 既定の経路は plan に現れない | 使わない。無ければ `Subnet` と表示する |
| `role: internet-gateway` | IGW | リソースが無い | 使わない。線は `Internet` から直接引く |

**種類の扱い:** `clouds/azure/test/coverage/azure.txt` の 263 種類は、ノード・部品に加えて、どの版のプロバイダにも無い 12 種類を `EXCLUDED` に理由付きで置く（確かめた版は azurerm 2.99 / 3.117 / 4.70 / 5.12）。リソースグループは部品で、枠にしない。権限の範囲を解決するときだけ読む。

**azapi:** `azapi_resource`（Azure の検証済みモジュールの書き方）は、`clouds/azure/extract/arm/azapi.mjs` が同じ実体の azurerm の種類に読み替える。`type` の ARM の種類は `arm-types.mjs` の表、`body` は ARM の入口と同じ `attributesOf`、`parent_id` は親か `scope` の属性になる。式は `body` の全体で 1 つなので、読めない値はどれも `body` の全体の参照を持つ。確認は `clouds/azure/test/fixtures/fix6-azure/azapi/` の実 plan（azapi 2.13）。表に無い種類（テレメトリの `Microsoft.Resources/deployments` など）は未対応の件数に残る。

**未対応:**

- `azapi_resource` の本体の中に書いた関連付けは、ARM の入口と違って分解しない。NIC の `loadBalancerBackendAddressPools`、サブネットの `natGateway` と `routeTable` の線が出ない。NSG は属性として読む
- `azapi_update_resource` と `azapi_resource` のデータソースは読まない
- `azurerm_virtual_network` の中に書いたインラインの `subnet` は枠にならない。NIC からは VNet までしか読めず、VM の `exposure` は `unknown` になる
- ロードバランサーの NAT 規則と、Azure Firewall の DNAT は `internet-access` にしない
- Key Vault のアクセスポリシーは `grant` にしない
- ユーザー定義ルートは読まない

## 抽出器の置き場所

| 場所 | 持つもの |
|---|---|
| `iac/` | IaC ごとの入口。ファイルやディレクトリの判別と中間形への変換 |
| `iac/terraform/` | Terraform のソースの読み取り（JSON 構文を含む） |
| `model/extract/plan/plan.mjs` | 中間形の索引と問い合わせ |
| `model/extract/plan/scopes.mjs` | 参照をモジュールをたどってブロックまで解決する |
| `model/extract/plan/instances.mjs` | ブロックへの参照をインスタンスに絞る。キー名などで決めたものは推定として残す |
| `model/extract/secrets/sensitive.mjs` | sensitive の値を見つけ、判定が読む形と画面に出す形に分ける |
| `clouds/<クラウド>/extract/` | 種類の表と、クラウドの解釈（`cloud.mjs` が入口） |
| `model/extract/clouds.mjs` | 種類の頭でクラウドを選ぶ |
| `model/extract/relations/links.mjs` | 読み方を個別に持たない種類の、既定の読み方 |

## 入口: ARM と Bicep

`iac/arm/` が ARM テンプレートの JSON を中間形にする。`$schema` が `deploymentTemplate.json` で終わるものを読む（リソースグループ、サブスクリプション、管理グループ、テナント）。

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

**上限:** `copy` は ARM の 800 件、`range` は 10000 件。リソースの総数は 4000 件、評価は 300 万回、1 つの値の大きさは 100 万まで。超えた分と、自分を呼ぶ関数は `meta.unreadModules` に残し、値は未確定にする。

**機密の値:** 属性の名前で伏せる（`resources.mjs` の `SENSITIVE_ATTR`）。azurerm 5.12 の schema の sensitive の属性と照らした。ブロックの中はすべて伏せる。`value`、`key`、`data` のように名前だけでは決まらない属性は、種類かブロックで決まるものだけを伏せる。

**読めないもの:**

- 値: `resourceGroup().location`、既定値の無い `parameters`、`@secure()` の値、`uniqueString`、`guid` は未確定。パラメータの既定値は定数として読む
- 名前が式のリソース: 同じ式の ID で指せる。値は未確定で、表示は読める部分だけ
- リソースグループの名前: 指定の無いデプロイでは読めないので、デプロイ先を 1 つの実体にする
- テンプレートの外の実体: Terraform のデータソースと同じ形で残す
- 件数の読めない `copy`、条件の読めないリソース、`templateLink`: `meta.unreadModules` に残す
- 表に無い種類: `arm_` を付けて残し、`meta.unsupported` の `arm` の件数に出す
- `dependsOn`: 順番の指定なので配線にしない

**確認:** `iac/arm/test/fixtures/` の `.bicep` を CLI 0.48.1 で build した実出力を置いた。`main.json` と `modular/main.json` は `clouds/azure/test/fixtures/main.tf` と同じ構成で、Terraform の plan と指摘・公開の状態・実体が一致する（`iac/arm/test/arm.test.mjs`）。`paas.json` は既定値と PaaS の読み方を確かめる。実際の Azure にはデプロイしていない。

**Terraform との差:** Bicep の `storage.name` は build で文字列になり、ARM に参照が残らない。`dependsOn` は読まないので、`app_settings` に名前で書いた線 1 本が出ない。

**未対応:**

- パラメータファイル（`*.parameters.json`、`.bicepparam`）
- コメント付きの JSON
- `templateLink` の外部テンプレート
- VM の中に書いた NIC（`networkInterfaceConfigurations`）。VM の `exposure` は `unknown`
- サブスクリプションの ID は読めないので、`account` は付かない

## 中間形

抽出器の内側の形は `terraform show -json` の部分集合にそろえる。`type` は Terraform の種類名を共通の語彙として使い、属性名も Terraform にそろえる。Terraform 以外の入口は `iac/intermediate.mjs` で組み立てて渡す。こうすると、同じ実体が IaC によらず同じ事実になる。

複数のスタックは `mergeStacks` がモジュールとして 1 つにまとめ、リソースに `stack` を付ける。スタックをまたぐ参照は、次の順で解決する。

1. スタックの `inputs`（呼び出しの式）に書かれた参照をたどる。値によらず解決できる
2. 適用済みの ID（`vpc-0abc...`）、ARN、GCP の URL とメールアドレスの、文字列の完全一致。リストは要素ごとに比べる

どちらでも解決できなければ線は出ず、`exposure` は `unknown` になる。名前の文字列はスタックの中でだけ解決する。dev と prod に同じ名前のロールがあっても、別の実体。

## 入口: Terraform の仲間

OpenTofu、Terragrunt、CDK for Terraform の出力は、どれも `terraform show -json` と同じ形。実ツールの出力で確かめた。

| 入口 | 手順 | 読み方 | 確かめた版 |
|---|---|---|---|
| OpenTofu | `tofu plan -out=plan.out`、`tofu show -json plan.out` | Terraform と同じ。`meta.generatedFrom` は `tofu show -json` | 1.13.2 |
| Terragrunt | `terragrunt run --all --non-interactive --out-dir . --json-out-dir . -- plan`。入力は親のディレクトリ | `iac/terragrunt/terragrunt.mjs`。`terragrunt.hcl` のあるディレクトリをユニットとして読む | 1.2.1 |
| CDK for Terraform | `cdktf synth`、`cdktf.out/stacks/<名前>` で `terraform plan`、`terraform show -json` | Terraform と同じ。ソースは `cdk.tf.json` | 0.21.0 |

**OpenTofu の判別:** plan の形は同じで、`terraform_version` に OpenTofu の版が入る。区別できるのはプロバイダの取得元（`registry.opentofu.org`）だけ。プロバイダの無い plan や、`registry.terraform.io` を明示した plan は Terraform として記録する。事実はどちらでも同じ。

**Terragrunt のユニット:** plan は `tfplan.json` か `plan.json`。ソースは `.terragrunt-cache` の中で `.terragrunt-module-manifest` のあるディレクトリ、無ければユニット自身。plan の無いユニットは `meta.unreadModules` に残す。

**ユニットをまたぐ参照:** `terragrunt.hcl` の `dependency` と `inputs` から、スタックの `inputs` を作る。plan の文字列は見ないので、`mock_outputs` でも実際の ID でも、同じ相手に解決する。

| 状況 | ディレクトリを渡す | `--stack` で渡す |
|---|---|---|
| `mock_outputs`（未適用） | 解決する | 解決しない。`unknown` |
| 実際の ID と ARN（適用済み） | 解決する | ID と ARN の一致で解決する |

`include` で親から受け取る `dependency` と `inputs`、`inputs = merge(...)` は読まない。適用済みなら ID の一致で解決する。

**JSON 構文のソース:** `*.tf.json` と `cdk.tf.json` は `iac/terraform/json-syntax.mjs` が HCL の形にしてから、`.tf` と同じ読み方をする。plan で未確定のポリシーはソースの式から読むので、読めないと結果が変わる。コード片は HCL の形で、行番号は JSON のファイルのもの。属性とブロックは区別しない。CDK for Terraform のスタックをまたぐ参照は `terraform_remote_state` で、確かめていない。

## 入口: Pulumi

`iac/pulumi/` が `pulumi stack export` と `pulumi preview --json`（`--show-sames` を推奨）を中間形にする。

| Pulumi | 中間形 |
|---|---|
| `aws:s3/bucket:Bucket`（aws、gcp、azure） | `aws_s3_bucket`。モジュールごとの頭 + 種類名の規則と、例外の表 |
| `vpcId`、`routes` | `vpc_id`、`route`。`camelCase` → `snake_case` と、例外の表（複数形、`name` → `function_name` など） |
| オブジェクトの値 | 1 要素の配列（`MaxItems 1` のブロック）。`tags` などの map はキーを変えない |
| `outputs`、`inputs` | 値は出力を優先し、入力で補う。式は入力から作る |
| `propertyDependencies` | 属性ごとの参照。ネストの中の位置は値の ID や ARN で決める。`dependencies` は使わない |
| 秘密の目印、`[secret]` | `(sensitive)`。平文は入れない |
| 未確定の目印 | `after_unknown` |
| カスタムリソースの親（コンポーネント、`pulumi:pulumi:Stack`） | ノードにしない。子だけを残す |
| `pulumi:providers:*`、preview の `config` | `provider_config`。リージョンとアカウントを読む |
| `get` で読んだリソース（`external`） | データソース |

アドレスは `<種類>.<論理名>`。使えない文字は `_` に置き換え、表示には元の名前を使う。

表（`iac/pulumi/tables/`）は `iac/pulumi/scripts/tables.mjs` が、プロバイダの `get-mapping`、`get-schema`、`bridge-metadata.json` から生成する（いずれも Apache-2.0）。pulumi-aws 7.52.1、pulumi-gcp 10.2.0、pulumi-azure 6.40.2。

`iac/pulumi/test/fixtures/` は実際の出力。`base` は `style/base` と同じ構成で、Terraform と同じ指摘と公開の状態になることをテストで固定している。適用前の preview は、ポリシーの値が未確定で読めるソースも無いので、ソースを読まない Terraform の plan と同じ結果になる。

Pulumi が古い名前を残すために作った `<種類>_legacy`（`BucketAclV2` など）は Terraform に無いので、生成のときに本来の種類にそろえる。

**未対応:** `aws-native:*`、`azure-native:*` は `translate.mjs` に変換が無く、未対応の件数として残る。invoke（`getPolicyDocument` など）は状態に残らないので、結果の値だけが読める。

## 入口

入力の判別は `iac/load.mjs`。入口は中間形だけを作り、クラウドの解釈は `clouds/<クラウド>/extract/` のものをそのまま使う。

| 入力 | 入口 | 読むもの |
|---|---|---|
| `terraform show -json` の出力 | `iac/terraform/terraform.mjs` | plan と `.tf` のソース |
| CloudFormation のテンプレート（JSON / YAML） | `iac/cloudformation/` | テンプレート |
| SAM のテンプレート | 同上 | `sam.mjs` が展開後の種類にしてから読む |
| `cdk.out` のディレクトリか `manifest.json` | 同上 | `manifest.json` の全スタック（ステージを含む） |
| Serverless Framework のプロジェクト | 同上 | `.serverless/cloudformation-template-update-stack.json` |
| テンプレートのディレクトリ | 同上 | 直下のテンプレートの全部。ネストで読むものを除く |
| Wrangler の設定（`wrangler.toml`、`wrangler.json`、`wrangler.jsonc`）か、それを含むディレクトリ | `iac/wrangler/` | 設定の全部（`node_modules` と隠しディレクトリを除く）。同じ場所に TOML と JSON があれば JSON |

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

CloudFormation と Terraform の比較は `iac/cloudformation/test/cloudformation.test.mjs` で固定している。`iac/cloudformation/test/fixtures/` のうち、`services/plan.json` は実際の terraform plan、`*.expanded.json` は aws-sam-translator の出力、`cdk*.out/` は実際の `cdk synth` の出力、`serverless/` は実際の `serverless package` の出力。ほかの YAML は手書き。

## 種類の扱い

| 区分 | 意味 | 置き場所 |
|---|---|---|
| ノード（個別の読み方あり） | 配線と権限を個別に読む | `clouds/<クラウド>/extract/types/catalog.mjs` |
| ノード（既定の読み方） | 書かれた参照から、置き場所と線を読む | `clouds/<クラウド>/extract/types/services.mjs` の `SERVICE_NODES` |
| 部品 | 本体の設定の一部。ノードにせず、関連リソースに出す | 同 `PART_TYPES` |

既定の読み方の線はラベルが `参照` で、向きは参照元 → 参照先。実行時のリクエストの向きとは限らない。読み方が分かっている配線は `CONNECTIONS` に書く。

分け方は「単独でサービスの実体として語れるか」だけで決める。association、attachment、rule、policy、stage、method、version、subscription のように本体があって初めて意味を持つものは部品。ロググループも書き込む処理の付属物として部品にする。

`clouds/<クラウド>/test/coverage/` は Terravision の `docs/node-types.md` の種類の一覧。すべての種類がノードか部品に入るか、`aws-exclusions.json` の別名か理由付きの除外に入ることをテストで確かめる（`clouds/aws/test/types/coverage.test.mjs`）。別名はアイコン用の仮の名前と実在の種類の対応、除外は枠やプロバイダに無い種類。 GCP は、リソースとして存在しない種類を `EXCLUDED` に理由付きで置く。

### 配線の表

`CONNECTIONS` の `from` と `to` は `type` のリソースの属性。`a.b.c` は入れ子のブロックをたどり、その道筋の参照だけを読む（属性の値を丸ごと式で書いたところから先は、その式の参照のすべて）。`'self'` はそのリソース自身、`'a>b'` は `a` が指すリソースの `b` の属性、`'*'` はそのリソースの参照のすべて。部品の先の本体につなぐときに使う。表に書いた組には参照の線を引かない。

`ATTRIBUTE_FLOWS`（AWS・Azure・GCP の `services.mjs`）は、属性の名前と指す先の種類で決まる名前付きの線。行は 2 通りある。`attribute` の無い行は指す先の種類（`targets`）だけで名前を決め、属性の名前がその種類の名前の最後の 2 語以上を含むとき（`kms_key_id` → `aws_kms_key`、`target_logically_air_gapped_backup_vault_arn` → `aws_backup_vault`）に引く。1 語だけの一致（`group_name`、`key_name`、`host_name`）は別の種類を指すことが多いので引かない。属性の名前が種類を名指ししないもの（`destination_arn` はログ出力、`secret_arn` はシークレット、`elb_name` はターゲット）は `attribute` の行に書き、こちらが先に効く。`attribute` の無い行は、同じ種類どうしの参照には引かない。表の行はスキーマの候補（`clouds/<クラウド>/test/coverage/<クラウド>-references.txt`）と照らし、どの属性にも当たらない行と、指す先の種類の行だけで同じ線になる `attribute` の行は lint で落ちる（`scripts/lint/flow-rows.mjs`）。誤った線が出たら、条件を足さずに、行を消すか `CONNECTIONS` の明示の行にする。属性の名前から先が決まらない参照は、名前の無い線のままにする。入れ子のブロックの中も読み、`inbound` の行は向きを逆にする。`CONNECTIONS` に書いた組と同じ組には引かない。属性の名前が自分の種類を指すもの（`google_bigquery_dataset` の一番上の `dataset_id` など）は自分の名前なので、名前の規則では読まない。台帳でも、一番上の属性で名前が自分の種類を指すものは `参照の線` にできず、`自分の名前` にする（`test/support/references.mjs`）。入れ子のブロックの `role` / `role_arn` の IAM ロールは runs-as になる。Azure も入れ子の `*identity_id` のユーザー割り当て ID を runs-as にする。OpenSearch と Elasticsearch のドメインの `master_user_arn` に書いた IAM ロールやユーザーは、ドメインへの権限（grant、操作は `master_user`）になる。

ほかを指す属性のうち線にしないものは、自分か指す先が図のノードでないもの（ロググループ、セキュリティグループのルール、API の部品、Front Door の部品など）で、`<クラウド>-references.json` に `ノードでない` と書く。

### 運用の種類

監視、バックアップ、統制、費用、証明書、パラメータは、実行時のリクエストが通らない。抽出器は `offPath` にし、表示器は `category: 'operations'` にする。索引の「運用」に出て、NW と処理フローには置かない。権限の視点には、許可の事実として出る。

## 未対応

- 複数のスタックの名前の解決は同じスタックの中だけ。またぐのは `inputs` と ID、ARN の完全一致
- 対象の読めない許可は `any:*`、`scope.targets: 'unknown'` で記録し、図の線にしない
- Azure の NSG に未確定の規則が 1 つでもあれば、優先度の高い拒否の可能性があるので `unknown` にする
- Terraform の未確定 JSON の `Resource = var.x` は、文字列の外部 ARN と区別できず、許可が残らない
- リスト全体が未確定の SG の参照（`[sg.id, var.x]`）は、plan の外の SG を数えられない

- `Public subnet` / `Private subnet` は AWS の経路の事実があるときだけ出る文言として残す
- 1 行で書いた `locals { a = b }` はソースから読めない。複数行なら読める
- GCP のファイアウォールで、優先する拒否に隠れた許可は、`exposure` では数えないが、線としては残る
- GCP の VPC の枠の中では、サブネットのリージョンを描かない
- GCP のファイアウォールポリシーは読まない。plan にあれば VM の `exposure` を `unknown` にする
- GCP の個別の読み方が無い公開経路（Workbench の外部 IP、Dataproc、App Engine のファイアウォールなど）は `exposure` を持たないか `unknown`
