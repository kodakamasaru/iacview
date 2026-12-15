# habitat/cloudflare の各リソースの詳細

ゾーン

#### habitat_network

module.tf.cloudflare_zone.habitat_network

##### 設定

**id**
1970110c60211b179bb53b7e49dab8d6

##### つながり

###### 入力（1 件）

- Internet Internet tcp/80, tcp/443 ネットワーク

###### 出力（5 件）

- Worker polished-salad-1db9 ルート, カスタムドメイン 依存 推定
- Worker app カスタムドメイン 依存 推定
- Worker api-docs カスタムドメイン 依存 推定
- Worker brain カスタムドメイン 依存 推定
- Worker frontend カスタムドメイン 依存 推定

###### 関連（6 件）

- workers_custom_domain app.habitat.network
- workers_custom_domain api.habitat.network
- workers_custom_domain brain.habitat.network
- workers_custom_domain home.habitat.network
- workers_custom_domain id.habitat.network
- workers_route https://*.id.habitat.network/.well-known/*

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.tf.cloudflare_zone.habitat_network（ソースなし）

---

Worker

#### api-docs

2026-08-05
module.workers.cloudflare_workers_script.api-docs

##### 問題（2 件）

- ▲ インターネットから到達（公開エンドポイント）（internet-reachable）
- ▲ 入口の迂回（habitat_network）（entry-bypass）

##### 設定

**互換日**
2026-08-05
全項目（2 件）
**compatibility_date**
2026-08-05
**script_name**
api-docs

##### つながり

###### 入力（2 件）

- Internet Internet tcp/80, tcp/443 ネットワーク
- ゾーン habitat_network カスタムドメイン 依存 推定

###### 関連（2 件）

- workers_custom_domain api.habitat.network
- workers_script_subdomain api-docs

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.workers.cloudflare_workers_script.api-docs（ソースなし）

---

Worker

#### app

2026-08-01
module.workers.cloudflare_workers_script.app

##### 問題（2 件）

- ▲ インターネットから到達（公開エンドポイント）（internet-reachable）
- ▲ 入口の迂回（habitat_network）（entry-bypass）

##### 設定

**互換日**
2026-08-01
**エントリ**
src/server/entry.ts
全項目（27 件）
**bindings**
**1**
**name**
DB
**type**
d1
**2**
**class_name**
DocRoom
**name**
DOC
**type**
durable_object_namespace
**3**
**class_name**
UserHost
**name**
USER_HOST
**type**
durable_object_namespace
**4**
**class_name**
GroupHost
**name**
GROUP_HOST
**type**
durable_object_namespace
**5**
**name**
APP_BASE_URL
**text**
********
**type**
plain_text
**6**
**name**
APP_HABITAT_URL
**text**
********
**type**
plain_text
**7**
**name**
APP_RUN_DOMAIN
**text**
********
**type**
plain_text
**8**
**name**
APP_HANDLE_RESOLVER
**type**
plain_text
**9**
**name**
APP_PLC_URL
**type**
plain_text
**compatibility_date**
2026-08-01
**main_module**
src/server/entry.ts
**script_name**
app

##### つながり

###### 入力（2 件）

- Internet Internet tcp/80, tcp/443 ネットワーク
- ゾーン habitat_network カスタムドメイン 依存 推定

###### 出力（1 件）

- D1 app バインディング 依存 推定

###### 関連（2 件）

- workers_custom_domain app.habitat.network
- workers_script_subdomain app

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.workers.cloudflare_workers_script.app（ソースなし）

---

Worker

#### app-demo

2026-08-01
module.workers.cloudflare_workers_script.app-demo

##### 問題（1 件）

- ▲ インターネットから到達（公開エンドポイント）（internet-reachable）

##### 設定

**互換日**
2026-08-01
**エントリ**
src/server/entry.ts
全項目（27 件）
**bindings**
**1**
**name**
DB
**type**
d1
**2**
**class_name**
DocRoom
**name**
DOC
**type**
durable_object_namespace
**3**
**class_name**
UserHost
**name**
USER_HOST
**type**
durable_object_namespace
**4**
**class_name**
GroupHost
**name**
GROUP_HOST
**type**
durable_object_namespace
**5**
**name**
APP_BASE_URL
**text**
********
**type**
plain_text
**6**
**name**
APP_HABITAT_URL
**text**
********
**type**
plain_text
**7**
**name**
APP_RUN_DOMAIN
**text**
********
**type**
plain_text
**8**
**name**
APP_HANDLE_RESOLVER
**type**
plain_text
**9**
**name**
APP_PLC_URL
**type**
plain_text
**compatibility_date**
2026-08-01
**main_module**
src/server/entry.ts
**script_name**
app-demo

##### つながり

###### 入力（1 件）

- Internet Internet tcp/80, tcp/443 ネットワーク

###### 出力（1 件）

- D1 app-demo バインディング 依存

###### 関連（1 件）

- workers_script_subdomain app-demo

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.workers.cloudflare_workers_script.app-demo（ソースなし）

---

Worker

#### brain

2026-08-01
module.workers.cloudflare_workers_script.brain

##### 問題（2 件）

- ▲ インターネットから到達（公開エンドポイント）（internet-reachable）
- ▲ 入口の迂回（habitat_network）（entry-bypass）

##### 設定

**互換日**
2026-08-01
**エントリ**
@tanstack/react-start/server-entry
全項目（11 件）
**bindings**
**1**
**name**
DB
**type**
d1
**2**
**name**
BRAIN_BASE_URL
**text**
********
**type**
plain_text
**3**
**name**
BRAIN_HABITAT_URL
**text**
********
**type**
plain_text
**compatibility_date**
2026-08-01
**main_module**
@tanstack/react-start/server-entry
**script_name**
brain

##### つながり

###### 入力（2 件）

- Internet Internet tcp/80, tcp/443 ネットワーク
- ゾーン habitat_network カスタムドメイン 依存 推定

###### 出力（1 件）

- D1 brain バインディング 依存 推定

###### 関連（2 件）

- workers_custom_domain brain.habitat.network
- workers_script_subdomain brain

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.workers.cloudflare_workers_script.brain（ソースなし）

---

Worker

#### frontend

module.tf.cloudflare_workers_script.frontend

##### 問題（0 件）

- ？ 到達性 未評価（internet-reachable）
- ？ 迂回 未評価（entry-bypass）

##### 設定

**script_name**
frontend

##### つながり

###### 入力（1 件）

- ゾーン habitat_network カスタムドメイン 依存 推定

###### 関連（1 件）

- workers_custom_domain home.habitat.network

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.tf.cloudflare_workers_script.frontend（ソースなし）

---

Worker

#### polished-salad-1db9

module.tf.cloudflare_workers_script.polished-salad-1db9

##### 問題（0 件）

- ？ 到達性 未評価（internet-reachable）
- ？ 迂回 未評価（entry-bypass）

##### 設定

**script_name**
polished-salad-1db9

##### つながり

###### 入力（1 件）

- ゾーン habitat_network ルート, カスタムドメイン 依存 推定

###### 関連（2 件）

- workers_custom_domain id.habitat.network
- workers_route https://*.id.habitat.network/.well-known/*

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.tf.cloudflare_workers_script.polished-salad-1db9（ソースなし）

---

D1

#### app

app
module.tf.cloudflare_d1_database.this["app"]

##### 設定

**名前**
app
全項目（2 件）
**account_id**
9d89c4466d31f841cc873ba3a8651df7
**name**
app

##### つながり

###### 入力（1 件）

- Worker app バインディング 依存 推定

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.tf.cloudflare_d1_database.this["app"] main.tf:68

```
resource "cloudflare_d1_database" "this" {
  for_each   = local.d1_databases
  account_id = var.account_id
  name       = each.key

  // Live usage stats; they change as the apps write data.
  lifecycle {
    ignore_changes = [file_size, num_tables, version]
  }
}
```

---

D1

#### app-demo

app-demo
module.workers.data.cloudflare_d1_database.app-demo

##### 設定

**名前**
app-demo
全項目（1 件）
**name**
app-demo

##### つながり

###### 入力（1 件）

- Worker app-demo バインディング 依存

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.workers.data.cloudflare_d1_database.app-demo（ソースなし）

---

D1

#### brain

brain
module.tf.cloudflare_d1_database.this["brain"]

##### 設定

**名前**
brain
全項目（2 件）
**account_id**
9d89c4466d31f841cc873ba3a8651df7
**name**
brain

##### つながり

###### 入力（1 件）

- Worker brain バインディング 依存 推定

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.tf.cloudflare_d1_database.this["brain"] main.tf:68

```
resource "cloudflare_d1_database" "this" {
  for_each   = local.d1_databases
  account_id = var.account_id
  name       = each.key

  // Live usage stats; they change as the apps write data.
  lifecycle {
    ignore_changes = [file_size, num_tables, version]
  }
}
```

---

ルールセット

#### default

http_request_dynamic_redirect
module.tf.cloudflare_ruleset.redirects

##### 設定

**フェーズ**
http_request_dynamic_redirect
**種類**
zone
全項目（25 件）
**kind**
zone
**name**
default
**phase**
http_request_dynamic_redirect
**rules**
**1**
**action**
redirect
**action_parameters**
**from_value**
**preserve_query_string**
false
**status_code**
301
**target_url**
**expression**
wildcard_replace(http.request.full_uri, r"https://chalk.habitat.network/*", r"********")
**description**
Redirect from chalk
**enabled**
true
**expression**
(http.request.full_uri wildcard r"https://chalk.habitat.network/*")
**2**
**action**
redirect
**action_parameters**
**from_value**
**preserve_query_string**
false
**status_code**
301
**target_url**
**expression**
wildcard_replace(http.request.full_uri, r"https://drop.habitat.network/*", r"********")
**description**
Redirect from drop
**enabled**
true
**expression**
(http.request.full_uri wildcard r"https://drop.habitat.network/*")
**3**
**action**
redirect
**action_parameters**
**from_value**
**preserve_query_string**
false
**status_code**
301
**target_url**
**expression**
wildcard_replace(http.request.full_uri, r"https://home.habitat.network/*", r"********")
**description**
Redirect from home
**enabled**
true
**expression**
(http.request.full_uri wildcard r"https://home.habitat.network/*")
**zone_id**
1970110c60211b179bb53b7e49dab8d6

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.tf.cloudflare_ruleset.redirects redirects.tf:22

```
resource "cloudflare_ruleset" "redirects" {
  zone_id = local.zone_id
  name    = "default"
  kind    = "zone"
  phase   = "http_request_dynamic_redirect"

  rules = [
    {
      action      = "redirect"
      description = "Redirect from chalk"
      enabled     = true
      expression  = "(http.request.full_uri wildcard r\"https://chalk.habitat.network/*\")"
      action_parameters = {
        from_value = {
          status_code           = 301
          preserve_query_string = false
          target_url = {
            expression = "wildcard_replace(http.request.full_uri, r\"https://chalk.habitat.network/*\", r\"********\")"
          }
        }
      }
    },
    {
      action      = "redirect"
      description = "Redirect from drop"
      enabled     = true
      expression  = "(http.request.full_uri wildcard r\"https://drop.habitat.network/*\")"
      action_parameters = {
        from_value = {
          status_code           = 301
          preserve_query_string = false
          target_url = {
            expression = "wildcard_replace(http.request.full_uri, r\"https://drop.habitat.network/*\", r\"********\")"
          }
        }
      }
    },
    {
      action      = "redirect"
      description = "Redirect from home"
      enabled     = true
      expression  = "(http.request.full_uri wildcard r\"https://home.habitat.network/*\")"
      action_parameters = {
        from_value = {
          status_code           = 301
          preserve_query_string = false
          target_url = {
            expression = "wildcard_replace(http.request.full_uri, r\"https://home.habitat.network/*\", r\"********\")"
          }
        }
      }
    },
  ]
}
```
