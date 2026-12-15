variable "account_id" {
  type = string
}

resource "cloudflare_queue" "jobs" {
  account_id = var.account_id
  queue_name = "report-jobs"
}

resource "cloudflare_d1_database" "reports" {
  account_id = var.account_id
  name       = "reports"
  read_replication = {
    mode = "disabled"
  }
}

resource "cloudflare_workers_script" "sitemap" {
  account_id  = var.account_id
  script_name = "sitemap-ping"
  content     = "export default { async scheduled() { await fetch('https://www.google.com/ping?sitemap=https://www.example.com/sitemap.xml') } }"
  main_module = "index.mjs"
}

resource "cloudflare_workers_cron_trigger" "sitemap" {
  account_id  = var.account_id
  script_name = cloudflare_workers_script.sitemap.script_name
  schedules = [{
    cron = "0 3 * * *"
  }]
}

resource "cloudflare_workers_script_subdomain" "sitemap" {
  account_id  = var.account_id
  script_name = cloudflare_workers_script.sitemap.script_name
  enabled     = false
}
