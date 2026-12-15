variable "account_id" {
  type = string
}

variable "google_client_secret" {
  type      = string
  sensitive = true
  default   = "dummy-google-client-secret-for-plan"
}

resource "cloudflare_zone" "main" {
  account = { id = var.account_id }
  name    = "example.com"
}

resource "cloudflare_zero_trust_access_identity_provider" "google" {
  account_id = var.account_id
  name       = "Google Workspace"
  type       = "google-apps"
  config = {
    client_id     = "1234567890-abc.apps.googleusercontent.com"
    client_secret = var.google_client_secret
    apps_domain   = "example.com"
  }
}

resource "cloudflare_zero_trust_access_group" "staff" {
  account_id = var.account_id
  name       = "staff"
  include = [{
    email_domain = { domain = "example.com" }
  }]
  require = [{
    login_method = { id = cloudflare_zero_trust_access_identity_provider.google.id }
  }]
}

resource "cloudflare_zero_trust_access_policy" "staff" {
  account_id = var.account_id
  name       = "staff only"
  decision   = "allow"
  include = [{
    group = { id = cloudflare_zero_trust_access_group.staff.id }
  }]
}

resource "cloudflare_pages_project" "intranet" {
  account_id        = var.account_id
  name              = "intranet"
  production_branch = "main"
}

resource "cloudflare_pages_domain" "intranet" {
  account_id   = var.account_id
  project_name = cloudflare_pages_project.intranet.name
  name         = "intranet.example.com"
}

resource "cloudflare_dns_record" "intranet" {
  zone_id = cloudflare_zone.main.id
  name    = "intranet.example.com"
  type    = "CNAME"
  content = "intranet.pages.dev"
  proxied = true
  ttl     = 1
}

resource "cloudflare_zero_trust_access_application" "intranet" {
  account_id       = var.account_id
  name             = "intranet"
  type             = "self_hosted"
  domain           = "intranet.example.com"
  session_duration = "24h"
  policies = [{
    id         = cloudflare_zero_trust_access_policy.staff.id
    precedence = 1
  }]
}

resource "cloudflare_pages_project" "handbook" {
  account_id        = var.account_id
  name              = "handbook"
  production_branch = "main"
}

resource "cloudflare_pages_domain" "handbook" {
  account_id   = var.account_id
  project_name = cloudflare_pages_project.handbook.name
  name         = "handbook.example.com"
}

resource "cloudflare_zero_trust_access_application" "handbook" {
  account_id = var.account_id
  name       = "handbook"
  type       = "self_hosted"
  self_hosted_domains = [
    "handbook.example.com",
    "handbook.pages.dev",
    "*.handbook.pages.dev",
  ]
  policies = [{
    id         = cloudflare_zero_trust_access_policy.staff.id
    precedence = 1
  }]
}

resource "cloudflare_zero_trust_access_application" "admin" {
  account_id = var.account_id
  name       = "admin"
  type       = "self_hosted"
  domain     = "admin.example.com"
  policies = [{
    id         = cloudflare_zero_trust_access_policy.staff.id
    precedence = 1
  }]
}
