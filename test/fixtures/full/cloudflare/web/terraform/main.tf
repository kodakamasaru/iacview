variable "account_id" {
  type = string
}

resource "cloudflare_zone" "main" {
  account = { id = var.account_id }
  name    = "example.com"
}

resource "cloudflare_pages_project" "corporate" {
  account_id        = var.account_id
  name              = "corporate"
  production_branch = "main"
  build_config = {
    build_command   = "npm run build"
    destination_dir = "dist"
  }
}

resource "cloudflare_pages_domain" "www" {
  account_id   = var.account_id
  project_name = cloudflare_pages_project.corporate.name
  name         = "www.example.com"
}

resource "cloudflare_dns_record" "www" {
  zone_id = cloudflare_zone.main.id
  name    = "www.example.com"
  type    = "CNAME"
  content = "corporate.pages.dev"
  proxied = true
  ttl     = 1
}

resource "cloudflare_dns_record" "mail" {
  zone_id  = cloudflare_zone.main.id
  name     = "example.com"
  type     = "MX"
  content  = "aspmx.l.google.com"
  priority = 1
  ttl      = 3600
}

resource "cloudflare_dns_record" "newsletter" {
  zone_id = cloudflare_zone.main.id
  name    = "news.example.com"
  type    = "CNAME"
  content = "custom.newsletter-saas.example.net"
  proxied = false
  ttl     = 3600
}

resource "cloudflare_r2_bucket" "media" {
  account_id = var.account_id
  name       = "corporate-media"
}

resource "cloudflare_r2_custom_domain" "media" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.media.name
  domain      = "media.example.com"
  zone_id     = cloudflare_zone.main.id
  enabled     = true
}

resource "cloudflare_turnstile_widget" "contact" {
  account_id = var.account_id
  name       = "contact"
  domains    = ["www.example.com"]
  mode       = "managed"
}
