variable "account_id" {
  type = string
}

resource "cloudflare_zone" "main" {
  account = { id = var.account_id }
  name    = "example.com"
}

resource "cloudflare_zero_trust_tunnel_cloudflared" "office" {
  account_id = var.account_id
  name       = "office"
  config_src = "cloudflare"
}

resource "cloudflare_zero_trust_tunnel_cloudflared_config" "office" {
  account_id = var.account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.office.id
  config = {
    ingress = [
      {
        hostname = "wiki.example.com"
        service  = "http://localhost:8080"
      },
      {
        hostname = "status.example.com"
        service  = "http://localhost:3001"
      },
      {
        service = "http_status:404"
      },
    ]
  }
}

resource "cloudflare_dns_record" "wiki" {
  zone_id = cloudflare_zone.main.id
  name    = "wiki.example.com"
  type    = "CNAME"
  content = "${cloudflare_zero_trust_tunnel_cloudflared.office.id}.cfargotunnel.com"
  proxied = true
  ttl     = 1
}

resource "cloudflare_dns_record" "status" {
  zone_id = cloudflare_zone.main.id
  name    = "status.example.com"
  type    = "CNAME"
  content = "${cloudflare_zero_trust_tunnel_cloudflared.office.id}.cfargotunnel.com"
  proxied = true
  ttl     = 1
}

resource "cloudflare_zero_trust_access_policy" "staff" {
  account_id = var.account_id
  name       = "staff"
  decision   = "allow"
  include = [{
    email_domain = { domain = "example.com" }
  }]
}

resource "cloudflare_zero_trust_access_application" "wiki" {
  account_id = var.account_id
  name       = "wiki"
  type       = "self_hosted"
  domain     = "wiki.example.com"
  policies = [{
    id         = cloudflare_zero_trust_access_policy.staff.id
    precedence = 1
  }]
}

resource "cloudflare_zero_trust_tunnel_cloudflared_virtual_network" "office" {
  account_id = var.account_id
  name       = "office"
}

resource "cloudflare_zero_trust_tunnel_cloudflared_route" "office" {
  account_id         = var.account_id
  tunnel_id          = cloudflare_zero_trust_tunnel_cloudflared.office.id
  network            = "10.10.0.0/16"
  virtual_network_id = cloudflare_zero_trust_tunnel_cloudflared_virtual_network.office.id
}

resource "cloudflare_zero_trust_network_hostname_route" "gitlab" {
  account_id = var.account_id
  hostname   = "gitlab.office.internal"
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.office.id
}

resource "cloudflare_zero_trust_access_application" "gitlab" {
  account_id = var.account_id
  name       = "gitlab"
  type       = "self_hosted"
  destinations = [{
    type     = "private"
    hostname = "gitlab.office.internal"
  }]
  policies = [{
    id         = cloudflare_zero_trust_access_policy.staff.id
    precedence = 1
  }]
}

resource "cloudflare_zero_trust_access_infrastructure_target" "bastion" {
  account_id = var.account_id
  hostname   = "bastion"
  ip = {
    ipv4 = {
      ip_addr            = "10.10.0.5"
      virtual_network_id = cloudflare_zero_trust_tunnel_cloudflared_virtual_network.office.id
    }
  }
}
