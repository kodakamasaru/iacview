# cloudflare-tunnel-gcp/terraform の各リソースの詳細

Access アプリケーション

#### Access application for http_app.example.com

self_hosted
cloudflare_zero_trust_access_application.http_app

##### 設定

**種類**
self_hosted
**ドメイン**
http_app.example.com
**セッション**
24h
全項目（8 件）
**account_id**
(sensitive)
**app_launcher_visible**
true
**domain**
http_app.example.com
**http_only_cookie_attribute**
true
**name**
Access application for http_app.example.com
**policies**
**precedence**
1
**session_duration**
24h
**type**
self_hosted

##### つながり

###### 入力（1 件）

- Internet Internet tcp/80, tcp/443 ネットワーク

###### 出力（1 件）

- Tunnel Terraform GCP tunnel Access で保護 依存

###### 関連（1 件）

- zero_trust_access_policy Allow email addresses

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
cloudflare_zero_trust_access_application.http_app Cloudflare-config.tf:70

```
resource "cloudflare_zero_trust_access_application" "http_app" {
	account_id       = "********"
	type             = "self_hosted"
	name             = "Access application for http_app.${var.cloudflare_zone}"
	domain           = "http_app.${var.cloudflare_zone}"
	policies = [
		{
			id = cloudflare_zero_trust_access_policy.allow_emails.id
			precedence = 1
		}
	]
}
```

---

Tunnel

#### Terraform GCP tunnel

Terraform GCP tunnel
cloudflare_zero_trust_tunnel_cloudflared.gcp_tunnel

##### 設定

**名前**
Terraform GCP tunnel
**構成の管理**
cloudflare
全項目（3 件）
**account_id**
(sensitive)
**config_src**
cloudflare
**name**
Terraform GCP tunnel

##### つながり

###### 入力（1 件）

- Access アプリケーション Access application for http_app.example.com Access で保護 依存

###### 出力（1 件）

- Compute Engine test プライベートネットワーク 依存

###### 関連（4 件）

- dns_record http_app
- zero_trust_tunnel_cloudflared_config gcp_tunnel_config
- zero_trust_tunnel_cloudflared_route example_tunnel_route
- zero_trust_tunnel_cloudflared_token gcp_tunnel_token

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
cloudflare_zero_trust_tunnel_cloudflared.gcp_tunnel Cloudflare-config.tf:3

```
resource "cloudflare_zero_trust_tunnel_cloudflared" "gcp_tunnel" {
	account_id    = "********"
	name          = "Terraform GCP tunnel"
	config_src    = "cloudflare"
}
```

---

Compute Engine

#### test

e2-medium
google_compute_instance.http_server

##### 問題（0 件）

- ？ 到達性 未評価（internet-reachable）
- ？ 迂回 未評価（entry-bypass）

##### 設定

**マシンタイプ**
e2-medium
**ゾーン**
us-central1-a
全項目（14 件）
**boot_disk**
**auto_delete**
true
**initialize_params**
**image**
ubuntu-os-cloud/ubuntu-2204-lts
**mode**
READ_WRITE
**can_ip_forward**
false
**deletion_policy**
DELETE
**deletion_protection**
false
**effective_labels**
**goog-terraform-provisioned**
true
**machine_type**
e2-medium
**metadata_startup_script**
data.cloudflare_zero_trust_tunnel_cloudflared_token.gcp_tunnel_token.token（未確定）
**name**
test
**network_interface**
**network**
default
**project**
testvm-123
**terraform_labels**
**goog-terraform-provisioned**
true
**zone**
us-central1-a

##### つながり

###### 入力（1 件）

- Tunnel Terraform GCP tunnel プライベートネットワーク 依存

###### 関連（2 件）

- zero_trust_tunnel_cloudflared_token gcp_tunnel_token
- zero_trust_tunnel_cloudflared_route example_tunnel_route

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
google_compute_instance.http_server GCP-config.tf:2

```
resource "google_compute_instance" "http_server" {
	name         = "test"
	machine_type = var.machine_type
	zone         = var.zone
	tags         = []
	boot_disk {
		initialize_params {
			image = "ubuntu-os-cloud/ubuntu-2204-lts"
		}
	}

	network_interface {
		network = "default"
		access_config {
			
		}
	}
	

	
	metadata_startup_script = "********"
}
```
