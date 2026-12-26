# cloudflare-templates/microfrontend の各リソースの詳細

ゾーン

#### example.com

example.com
data.cloudflare_zone.example_com

##### 設定

**ドメイン**
example.com
全項目（1 件）
**name**
example.com

##### つながり

###### 入力（1 件）

- Internet Internet tcp/80, tcp/443 ネットワーク

###### 出力（1 件）

- Worker microfrontend-template ルート 依存

###### 関連（1 件）

- workers_route example.com/*

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
data.cloudflare_zone.example_com（ソースなし）

---

Worker

#### microfrontend-template

2025-10-08
cloudflare_workers_script.microfrontend-template

##### 問題（2 件）

- ▲ インターネットから到達（公開エンドポイント）（internet-reachable）
- ▲ 入口の迂回（example.com）（entry-bypass）

##### 設定

**互換日**
2025-10-08
**エントリ**
./index.ts
全項目（12 件）
**bindings**
**1**
**name**
********
**service**
worker-a
**type**
service
**2**
**name**
********
**service**
worker-b
**type**
service
**3**
**name**
ROUTES
**text**
********
**type**
plain_text
**compatibility_date**
2025-10-08
**main_module**
./index.ts
**script_name**
microfrontend-template

##### つながり

###### 入力（2 件）

- Internet Internet tcp/80, tcp/443 ネットワーク
- ゾーン example.com ルート 依存

###### 出力（2 件）

- Worker worker-a バインディング 依存
- Worker worker-b バインディング 依存

###### 関連（2 件）

- workers_route example.com/*
- workers_script_subdomain microfrontend-template

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
cloudflare_workers_script.microfrontend-template（ソースなし）

---

Worker

#### worker-a

cloudflare_workers_script.worker-a

##### 問題（0 件）

- ？ 到達性 未評価（internet-reachable）

##### 設定

**script_name**
worker-a

##### つながり

###### 入力（1 件）

- Worker microfrontend-template バインディング 依存

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
cloudflare_workers_script.worker-a（ソースなし）

---

Worker

#### worker-b

cloudflare_workers_script.worker-b

##### 問題（0 件）

- ？ 到達性 未評価（internet-reachable）

##### 設定

**script_name**
worker-b

##### つながり

###### 入力（1 件）

- Worker microfrontend-template バインディング 依存

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
cloudflare_workers_script.worker-b（ソースなし）
