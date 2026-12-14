variable "account_id" {
  type = string
}

variable "db_password" {
  type      = string
  sensitive = true
  default   = "dummy-db-password-for-plan"
}

resource "cloudflare_r2_bucket" "uploads" {
  account_id = var.account_id
  name       = "uploads"
}

resource "cloudflare_r2_bucket" "events" {
  account_id = var.account_id
  name       = "event-archive"
}

resource "cloudflare_queue" "uploaded" {
  account_id = var.account_id
  queue_name = "uploaded"
}

resource "cloudflare_r2_bucket_event_notification" "uploaded" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.uploads.name
  queue_id    = cloudflare_queue.uploaded.queue_id
  rules = [{
    actions = ["PutObject"]
  }]
}

resource "cloudflare_d1_database" "app" {
  account_id = var.account_id
  name       = "app"
  read_replication = {
    mode = "disabled"
  }
}

resource "cloudflare_workers_kv_namespace" "sessions" {
  account_id = var.account_id
  title      = "sessions"
}

resource "cloudflare_hyperdrive_config" "legacy" {
  account_id = var.account_id
  name       = "legacy-postgres"
  origin = {
    database = "legacy"
    host     = "db.legacy.example.net"
    password = var.db_password
    port     = 5432
    scheme   = "postgres"
    user     = "app"
  }
}

resource "cloudflare_r2_managed_domain" "events" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.events.name
  enabled     = true
}
