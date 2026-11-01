// GCP の読み解きの検証用。本物のクラウドには接続しない（ダミーのトークンで plan だけを取る）。
terraform {
  required_providers {
    google      = { source = "hashicorp/google", version = "~> 6.0" }
    google-beta = { source = "hashicorp/google-beta", version = "~> 6.0" }
  }
}
provider "google" {
  project      = "deep-project"
  region       = "asia-northeast1"
  access_token = "dummy"
}
provider "google-beta" {
  project      = "deep-project"
  region       = "europe-west1"
  access_token = "dummy"
}

# ---------- ネットワーク。参照ではなく URL と名前で書く ----------
resource "google_compute_network" "vpc" {
  name                    = "vpc"
  auto_create_subnetworks = false
}
resource "google_compute_subnetwork" "tokyo" {
  name          = "tokyo"
  ip_cidr_range = "10.0.1.0/24"
  region        = "asia-northeast1"
  network       = "https://www.googleapis.com/compute/v1/projects/deep-project/global/networks/vpc"
  depends_on    = [google_compute_network.vpc]
}
resource "google_compute_subnetwork" "iowa" {
  name          = "iowa"
  ip_cidr_range = "10.0.2.0/24"
  region        = "us-central1"
  network       = "vpc"
  depends_on    = [google_compute_network.vpc]
}
resource "google_service_account" "web" { account_id = "web-sa" }
resource "google_service_account" "worker" { account_id = "worker-sa" }

# ---------- ファイアウォール ----------
resource "google_compute_firewall" "everyone_http" {
  name          = "everyone-http"
  network       = google_compute_network.vpc.name
  source_ranges = ["0.0.0.0/0"]
  allow {
    protocol = "tcp"
    ports    = ["80"]
  }
}
resource "google_compute_firewall" "web_ssh" {
  name          = "web-ssh"
  network       = google_compute_network.vpc.name
  priority      = 1000
  source_ranges = ["0.0.0.0/0"]
  target_tags   = ["web"]
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}
resource "google_compute_firewall" "deny_ssh" {
  name          = "deny-ssh"
  network       = google_compute_network.vpc.name
  priority      = 900
  source_ranges = ["0.0.0.0/0"]
  target_tags   = ["locked"]
  deny {
    protocol = "tcp"
    ports    = ["22", "80"]
  }
}
resource "google_compute_firewall" "disabled" {
  name          = "disabled"
  network       = google_compute_network.vpc.name
  disabled      = true
  source_ranges = ["0.0.0.0/0"]
  target_tags   = ["never"]
  allow {
    protocol = "tcp"
    ports    = ["3389"]
  }
}
resource "google_compute_firewall" "egress" {
  name               = "egress"
  network            = google_compute_network.vpc.name
  direction          = "EGRESS"
  destination_ranges = ["0.0.0.0/0"]
  target_tags        = ["never"]
  allow { protocol = "all" }
}
resource "google_compute_firewall" "tag_to_tag" {
  name        = "tag-to-tag"
  network     = google_compute_network.vpc.name
  source_tags = ["web"]
  target_tags = ["worker"]
  allow {
    protocol = "tcp"
    ports    = ["9000"]
  }
}

# ---------- VM ----------
resource "google_compute_instance" "web" {
  name         = "web"
  machine_type = "e2-small"
  zone         = "asia-northeast1-a"
  tags         = ["web"]
  boot_disk {
    initialize_params { image = "debian-cloud/debian-12" }
  }
  network_interface {
    subnetwork = google_compute_subnetwork.tokyo.id
    access_config {}
  }
  service_account {
    email  = "web-sa@deep-project.iam.gserviceaccount.com"
    scopes = ["cloud-platform"]
  }
}
resource "google_compute_instance" "locked" {
  name         = "locked"
  machine_type = "e2-small"
  zone         = "us-central1-b"
  tags         = ["locked"]
  boot_disk {
    initialize_params { image = "debian-cloud/debian-12" }
  }
  network_interface {
    subnetwork = google_compute_subnetwork.iowa.id
    access_config {}
  }
}
resource "google_compute_instance" "worker" {
  name         = "worker"
  machine_type = "e2-small"
  zone         = "us-central1-b"
  tags         = ["worker"]
  boot_disk {
    initialize_params { image = "debian-cloud/debian-12" }
  }
  network_interface { subnetwork = "iowa" }
  depends_on = [google_compute_subnetwork.iowa]
}
resource "google_compute_instance" "default_network" {
  name         = "default-network"
  machine_type = "e2-small"
  zone         = "asia-northeast1-b"
  boot_disk {
    initialize_params { image = "debian-cloud/debian-12" }
  }
  network_interface {
    network = "default"
    access_config {}
  }
}
resource "google_compute_instance_template" "app" {
  name_prefix  = "app-"
  machine_type = "e2-small"
  tags         = ["web"]
  disk {
    source_image = "debian-cloud/debian-12"
  }
  network_interface {
    subnetwork = google_compute_subnetwork.tokyo.id
    access_config {}
  }
  service_account {
    email  = google_service_account.worker.email
    scopes = ["cloud-platform"]
  }
}
resource "google_compute_region_instance_group_manager" "app" {
  name               = "app"
  region             = "asia-northeast1"
  base_instance_name = "app"
  version { instance_template = google_compute_instance_template.app.id }
}

# ---------- ロードバランサー ----------
resource "google_compute_health_check" "app" {
  name = "app"
  http_health_check { port = 80 }
}
resource "google_compute_security_policy" "armor" { name = "armor" }
resource "google_compute_backend_service" "app" {
  name            = "app"
  health_checks   = [google_compute_health_check.app.id]
  security_policy = google_compute_security_policy.armor.id
  backend { group = google_compute_region_instance_group_manager.app.instance_group }
}
resource "google_compute_backend_bucket" "assets" {
  name        = "assets"
  bucket_name = google_storage_bucket.assets.name
}
resource "google_compute_region_network_endpoint_group" "api" {
  name                  = "api"
  region                = "asia-northeast1"
  network_endpoint_type = "SERVERLESS"
  cloud_run { service = google_cloud_run_v2_service.internal.name }
}
resource "google_compute_backend_service" "api" {
  name = "api"
  backend { group = google_compute_region_network_endpoint_group.api.id }
}
resource "google_compute_url_map" "site" {
  name            = "site"
  default_service = google_compute_backend_service.app.id
  host_rule {
    hosts        = ["example.com"]
    path_matcher = "paths"
  }
  path_matcher {
    name            = "paths"
    default_service = google_compute_backend_bucket.assets.id
    path_rule {
      paths   = ["/api/*"]
      service = google_compute_backend_service.api.id
    }
  }
}
resource "google_compute_target_http_proxy" "site" {
  name    = "site"
  url_map = google_compute_url_map.site.id
}
resource "google_compute_global_forwarding_rule" "site" {
  name       = "site"
  target     = google_compute_target_http_proxy.site.id
  port_range = "80"
}
resource "google_compute_forwarding_rule" "internal" {
  name                  = "internal"
  region                = "asia-northeast1"
  load_balancing_scheme = "INTERNAL"
  backend_service       = google_compute_region_backend_service.internal.id
  all_ports             = true
  network               = google_compute_network.vpc.id
  subnetwork            = google_compute_subnetwork.tokyo.id
}
resource "google_compute_region_backend_service" "internal" {
  name   = "internal"
  region = "asia-northeast1"
}

# ---------- GKE ----------
resource "google_container_cluster" "open" {
  name       = "open"
  location   = "asia-northeast1"
  network    = google_compute_network.vpc.id
  subnetwork = google_compute_subnetwork.tokyo.id
  node_config {
    service_account = google_service_account.worker.email
    tags            = ["worker"]
  }
}
resource "google_container_node_pool" "open" {
  name     = "pool"
  location = "asia-northeast1"
  cluster  = google_container_cluster.open.name
  node_config { machine_type = "e2-small" }
}
resource "google_container_cluster" "closed" {
  name       = "closed"
  location   = "asia-northeast1-a"
  network    = google_compute_network.vpc.id
  subnetwork = google_compute_subnetwork.tokyo.id
  private_cluster_config {
    enable_private_nodes    = true
    enable_private_endpoint = true
    master_ipv4_cidr_block  = "172.16.0.0/28"
  }
}

# ---------- サーバーレス ----------
resource "google_artifact_registry_repository" "images" {
  repository_id = "images"
  location      = "asia-northeast1"
  format        = "DOCKER"
}
resource "google_cloud_run_v2_service" "internal" {
  name     = "internal"
  location = "asia-northeast1"
  ingress  = "INGRESS_TRAFFIC_INTERNAL_ONLY"
  template {
    service_account = google_service_account.worker.email
    containers {
      image = "asia-northeast1-docker.pkg.dev/deep-project/images/app:latest"
      env {
        name  = "BUCKET"
        value = google_storage_bucket.assets.name
      }
    }
  }
}
resource "google_cloud_run_v2_service_iam_member" "internal_public" {
  name     = google_cloud_run_v2_service.internal.name
  location = "asia-northeast1"
  role     = "roles/run.invoker"
  member   = "allUsers"
}
resource "google_cloudfunctions2_function" "hook" {
  name     = "hook"
  location = "asia-northeast1"
  build_config {
    runtime     = "nodejs22"
    entry_point = "main"
    source {
      storage_source {
        bucket = google_storage_bucket.assets.name
        object = "hook.zip"
      }
    }
  }
  service_config { service_account_email = google_service_account.worker.email }
  event_trigger {
    event_type   = "google.cloud.pubsub.topic.v1.messagePublished"
    pubsub_topic = google_pubsub_topic.events.id
  }
}
resource "google_cloud_run_service_iam_member" "hook_public" {
  service  = google_cloudfunctions2_function.hook.name
  location = "asia-northeast1"
  role     = "roles/run.invoker"
  member   = "allAuthenticatedUsers"
}
resource "google_pubsub_topic" "events" { name = "events" }
resource "google_pubsub_subscription" "push" {
  name  = "push"
  topic = google_pubsub_topic.events.id
  push_config { push_endpoint = google_cloud_run_v2_service.internal.uri }
}
resource "google_cloud_scheduler_job" "tick" {
  name     = "tick"
  schedule = "0 * * * *"
  region   = "asia-northeast1"
  pubsub_target {
    topic_name = google_pubsub_topic.events.id
    data       = "dGljaw=="
  }
}
resource "google_logging_project_sink" "audit" {
  name        = "audit"
  destination = "storage.googleapis.com/${google_storage_bucket.locked.name}"
}

# ---------- データ ----------
resource "google_storage_bucket" "assets" {
  name     = "deep-assets"
  location = "ASIA-NORTHEAST1"
}
resource "google_storage_bucket" "locked" {
  name                     = "deep-locked"
  location                 = "US"
  public_access_prevention = "enforced"
}
resource "google_storage_bucket_iam_member" "locked_public" {
  bucket = "deep-locked"
  role   = "roles/storage.objectViewer"
  member = "allUsers"
}
resource "google_storage_bucket" "legacy" {
  name     = "deep-legacy"
  location = "NAM4"
}
resource "google_storage_bucket_acl" "legacy" {
  bucket         = google_storage_bucket.legacy.name
  predefined_acl = "publicRead"
}
resource "google_storage_bucket" "uniform" {
  name                        = "deep-uniform"
  location                    = "EU"
  uniform_bucket_level_access = true
}
resource "google_storage_bucket_iam_binding" "uniform" {
  bucket  = google_storage_bucket.uniform.name
  role    = "roles/storage.admin"
  members = ["serviceAccount:${google_service_account.web.email}", "user:alice@example.com"]
}
resource "google_sql_database_instance" "private" {
  name             = "private"
  region           = "us-central1"
  database_version = "POSTGRES_16"
  settings {
    tier = "db-f1-micro"
    ip_configuration {
      ipv4_enabled    = false
      private_network = google_compute_network.vpc.id
    }
  }
}
resource "google_sql_database_instance" "narrow" {
  name             = "narrow"
  database_version = "MYSQL_8_0"
  settings {
    tier = "db-f1-micro"
    ip_configuration {
      ipv4_enabled = true
      authorized_networks {
        name  = "office"
        value = "203.0.113.0/24"
      }
    }
  }
}
resource "google_redis_instance" "cache" {
  name               = "cache"
  memory_size_gb     = 1
  authorized_network = google_compute_network.vpc.id
}
resource "google_alloydb_cluster" "main" {
  cluster_id = "main"
  location   = "asia-northeast1"
  network_config { network = google_compute_network.vpc.id }
}
resource "google_alloydb_instance" "open" {
  cluster       = google_alloydb_cluster.main.name
  instance_id   = "open"
  instance_type = "PRIMARY"
  network_config {
    enable_public_ip = true
    authorized_external_networks { cidr_range = "0.0.0.0/0" }
  }
}
resource "google_bigquery_dataset" "shared" {
  dataset_id = "shared"
  location   = "US"
  access {
    role         = "READER"
    special_group = "allAuthenticatedUsers"
  }
  access {
    role          = "WRITER"
    user_by_email = google_service_account.web.email
  }
}
resource "google_secret_manager_secret" "token" {
  secret_id = "token"
  replication {
    auto {}
  }
}
resource "google_secret_manager_secret_iam_member" "web" {
  secret_id = "token"
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:web-sa@deep-project.iam.gserviceaccount.com"
  depends_on = [google_secret_manager_secret.token, google_service_account.web]
}
resource "google_pubsub_topic_iam_binding" "events" {
  topic   = google_pubsub_topic.events.name
  role    = "roles/pubsub.publisher"
  members = ["allUsers"]
}

# ---------- 権限 ----------
data "google_iam_policy" "owners" {
  binding {
    role    = "roles/secretmanager.admin"
    members = ["serviceAccount:${google_service_account.worker.email}"]
  }
  binding {
    role    = "roles/secretmanager.viewer"
    members = ["allUsers"]
  }
}
resource "google_secret_manager_secret" "policed" {
  secret_id = "policed"
  replication {
    auto {}
  }
}
resource "google_secret_manager_secret_iam_policy" "policed" {
  secret_id   = google_secret_manager_secret.policed.id
  policy_data = data.google_iam_policy.owners.policy_data
}
resource "google_project_iam_custom_role" "reader" {
  role_id     = "bucketReader"
  title       = "reader"
  permissions = ["storage.objects.get", "storage.objects.list"]
}
resource "google_project_iam_member" "custom" {
  project = "deep-project"
  role    = google_project_iam_custom_role.reader.id
  member  = "serviceAccount:${google_service_account.worker.email}"
}
resource "google_storage_bucket_iam_member" "custom" {
  bucket = google_storage_bucket.assets.name
  role   = google_project_iam_custom_role.reader.id
  member = "serviceAccount:${google_service_account.web.email}"
}
resource "google_project_iam_member" "viewer" {
  project = "deep-project"
  role    = "roles/viewer"
  member  = "serviceAccount:${google_service_account.web.email}"
}
resource "google_project_iam_binding" "owner" {
  project = "deep-project"
  role    = "roles/owner"
  members = ["user:root@example.com"]
}
resource "google_project_iam_member" "limited_owner" {
  project = "deep-project"
  role    = "roles/owner"
  member  = "serviceAccount:${google_service_account.web.email}"
  condition {
    title      = "until"
    expression = "request.time < timestamp(\"2027-01-01T00:00:00Z\")"
  }
}
resource "google_folder_iam_member" "folder" {
  folder = "folders/123"
  role   = "roles/editor"
  member = "group:admins@example.com"
}
resource "google_service_account_iam_member" "impersonate" {
  service_account_id = google_service_account.worker.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.web.email}"
}
resource "google_project" "other" {
  name       = "other"
  project_id = "other-project"
}
resource "google_storage_bucket_iam_member" "unread" {
  bucket = google_storage_bucket.uniform.name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_project.other.number}-compute@developer.gserviceaccount.com"
}

# ---------- 別のプロジェクト、google-beta ----------
resource "google_storage_bucket" "elsewhere" {
  project  = "other-project"
  name     = "deep-elsewhere"
  location = "asia-northeast1"
}
resource "google_compute_network" "beta" {
  provider                = google-beta
  name                    = "beta"
  auto_create_subnetworks = false
}
resource "google_api_gateway_api" "api" {
  provider = google-beta
  api_id   = "api"
}
resource "google_api_gateway_api_config" "v1" {
  provider      = google-beta
  api           = google_api_gateway_api.api.api_id
  api_config_id = "v1"
  openapi_documents {
    document {
      path     = "spec.yaml"
      contents = "e30="
    }
  }
}
resource "google_api_gateway_gateway" "gw" {
  provider   = google-beta
  gateway_id = "gw"
  api_config = google_api_gateway_api_config.v1.id
}

# ---------- 書き方の違い。ほかのルールと混ざらないよう、別のネットワークに置く ----------
resource "google_compute_network" "edge" {
  name                    = "edge"
  auto_create_subnetworks = false
}
resource "google_compute_subnetwork" "edge" {
  name             = "edge"
  ip_cidr_range    = "10.9.0.0/24"
  region           = "asia-northeast1"
  network          = google_compute_network.edge.id
  stack_type       = "IPV4_IPV6"
  ipv6_access_type = "EXTERNAL"
}
resource "google_compute_firewall" "v6_all" {
  name          = "v6-all"
  network       = google_compute_network.edge.name
  source_ranges = ["::/0"]
  target_tags   = ["v6"]
  allow {
    protocol = "tcp"
    ports    = ["443"]
  }
}
resource "google_compute_firewall" "v4_allow" {
  name          = "v4-allow"
  network       = google_compute_network.edge.name
  priority      = 1000
  source_ranges = ["0.0.0.0/0"]
  target_tags   = ["v4"]
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}
resource "google_compute_firewall" "v6_deny" {
  name          = "v6-deny"
  network       = google_compute_network.edge.name
  priority      = 900
  source_ranges = ["::/0"]
  target_tags   = ["v4"]
  deny { protocol = "all" }
}
resource "google_compute_firewall" "outside_account" {
  name                    = "outside-account"
  network                 = google_compute_network.edge.name
  source_ranges           = ["0.0.0.0/0"]
  target_service_accounts = ["builder@other-project.iam.gserviceaccount.com"]
  allow {
    protocol = "tcp"
    ports    = ["8080"]
  }
}
resource "google_compute_instance" "ipv6_only" {
  name         = "ipv6-only"
  machine_type = "e2-small"
  zone         = "asia-northeast1-a"
  tags         = ["v6"]
  boot_disk {
    initialize_params { image = "debian-cloud/debian-12" }
  }
  network_interface {
    subnetwork = google_compute_subnetwork.edge.id
    stack_type = "IPV4_IPV6"
    ipv6_access_config { network_tier = "PREMIUM" }
  }
}
resource "google_compute_instance" "ipv4_behind_v6_deny" {
  name         = "ipv4-behind-v6-deny"
  machine_type = "e2-small"
  zone         = "asia-northeast1-a"
  tags         = ["v4"]
  boot_disk {
    initialize_params { image = "debian-cloud/debian-12" }
  }
  network_interface {
    subnetwork = google_compute_subnetwork.edge.id
    access_config {}
  }
}
resource "google_compute_instance" "outside_account" {
  name         = "outside-account"
  machine_type = "e2-small"
  zone         = "asia-northeast1-a"
  boot_disk {
    initialize_params { image = "debian-cloud/debian-12" }
  }
  network_interface {
    subnetwork = google_compute_subnetwork.edge.id
    access_config {}
  }
  service_account {
    email  = "builder@other-project.iam.gserviceaccount.com"
    scopes = ["cloud-platform"]
  }
}
resource "google_storage_bucket" "default_object_acl" {
  name     = "deep-default-object-acl"
  location = "US"
}
resource "google_storage_default_object_acl" "open" {
  bucket      = google_storage_bucket.default_object_acl.name
  role_entity = ["READER:allUsers"]
}
resource "google_storage_bucket" "object_acl" {
  name     = "deep-object-acl"
  location = "US"
}
resource "google_storage_object_acl" "open" {
  bucket         = google_storage_bucket.object_acl.name
  object         = "a.txt"
  predefined_acl = "publicRead"
}
resource "google_bigquery_dataset" "separate_access" {
  dataset_id = "separate_access"
  location   = "US"
}
resource "google_bigquery_dataset_access" "open" {
  dataset_id    = google_bigquery_dataset.separate_access.dataset_id
  role          = "READER"
  special_group = "allAuthenticatedUsers"
}
resource "google_container_cluster" "narrow" {
  name     = "narrow"
  location = "asia-northeast1"
  master_authorized_networks_config {
    cidr_blocks { cidr_block = "203.0.113.0/24" }
  }
}
resource "google_container_cluster" "ip_off" {
  name     = "ip-off"
  location = "asia-northeast1"
  control_plane_endpoints_config {
    ip_endpoints_config { enabled = false }
  }
}
resource "google_container_cluster" "dns_open" {
  name     = "dns-open"
  location = "asia-northeast1"
  control_plane_endpoints_config {
    dns_endpoint_config { allow_external_traffic = true }
    ip_endpoints_config { enabled = false }
  }
}
resource "google_cloud_run_v2_service" "members_only" {
  name     = "members-only"
  location = "asia-northeast1"
  template {
    containers { image = "gcr.io/demo/api" }
  }
}
resource "google_cloud_run_v2_service_iam_binding" "members_only" {
  name     = google_cloud_run_v2_service.members_only.name
  location = "asia-northeast1"
  role     = "roles/run.invoker"
  members  = ["user:a@example.com"]
}
resource "google_secret_manager_secret" "encoded" {
  secret_id = "encoded"
  replication {
    auto {}
  }
}
resource "google_secret_manager_secret_iam_policy" "encoded" {
  secret_id = google_secret_manager_secret.encoded.id
  policy_data = jsonencode({
    bindings = [{ role = "roles/secretmanager.viewer", members = ["allUsers", "serviceAccount:${google_project.other.number}@example.com"] }]
  })
}
