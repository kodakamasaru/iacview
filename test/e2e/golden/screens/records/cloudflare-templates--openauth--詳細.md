# cloudflare-templates/openauth の各リソースの詳細

Worker

#### template

2025-10-08
openauth-template · cloudflare_workers_script.openauth-template

##### 問題（1 件）

- ▲ インターネットから到達（公開エンドポイント）（internet-reachable）

##### 設定

**互換日**
2025-10-08
**エントリ**
src/index.ts
全項目（8 件）
**bindings**
**1**
**name**
AUTH_STORAGE
**namespace_id**
afec91ff3f7e4b0b9b9323fc6cf5ff85
**type**
kv_namespace
**2**
**name**
AUTH_DB
**type**
d1
**compatibility_date**
2025-10-08
**main_module**
src/index.ts
**script_name**
openauth-template

##### つながり

###### 入力（1 件）

- Internet Internet tcp/80, tcp/443 ネットワーク

###### 出力（2 件）

- D1 template-auth-db バインディング 依存
- Workers KV AUTH_STORAGE バインディング 依存

###### 関連（1 件）

- workers_script_subdomain openauth-template

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
cloudflare_workers_script.openauth-template（ソースなし）

---

D1

#### template-auth-db

openauth-template-auth-db
openauth-template-auth-db · data.cloudflare_d1_database.openauth-template-auth-db

##### 設定

**名前**
openauth-template-auth-db
全項目（2 件）
**database_id**
d4dfb2e9-2fd3-4d04-9c83-57b4336a5958
**name**
openauth-template-auth-db

##### つながり

###### 入力（1 件）

- Worker template バインディング 依存

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
data.cloudflare_d1_database.openauth-template-auth-db（ソースなし）

---

Workers KV

#### AUTH_STORAGE

cloudflare_workers_kv_namespace.AUTH_STORAGE

##### 設定

**id**
afec91ff3f7e4b0b9b9323fc6cf5ff85

##### つながり

###### 入力（1 件）

- Worker template バインディング 依存

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
cloudflare_workers_kv_namespace.AUTH_STORAGE（ソースなし）
