terraform {
  required_providers { google = { source = "hashicorp/google", version = "~> 6.0" } }
}
provider "google" {
  project      = "demo-project"
  region       = "asia-northeast1"
  access_token = "dummy"
}
resource "google_compute_network" "main" {
  name                    = "main"
  auto_create_subnetworks = false
}
resource "google_compute_subnetwork" "app" {
  name          = "app"
  ip_cidr_range = "10.0.1.0/24"
  network       = google_compute_network.main.id
}
resource "google_service_account" "app" { account_id = "app-sa" }
resource "google_compute_firewall" "ssh" {
  name          = "allow-ssh"
  network       = google_compute_network.main.id
  source_ranges = ["0.0.0.0/0"]
  target_tags   = ["web"]
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}
resource "google_compute_firewall" "internal" {
  name                    = "app-to-db"
  network                 = google_compute_network.main.id
  source_service_accounts = [google_service_account.app.email]
  target_service_accounts = [google_service_account.app.email]
  allow {
    protocol = "tcp"
    ports    = ["5432", "8000-9000"]
  }
}
resource "google_compute_instance" "public" {
  name         = "public"
  machine_type = "e2-small"
  zone         = "asia-northeast1-a"
  tags         = ["web"]
  boot_disk {
    initialize_params { image = "debian-cloud/debian-12" }
  }
  network_interface {
    subnetwork = google_compute_subnetwork.app.id
    access_config {}
  }
  service_account {
    email  = google_service_account.app.email
    scopes = ["cloud-platform"]
  }
}
resource "google_compute_instance" "private" {
  name         = "private"
  machine_type = "e2-small"
  zone         = "asia-northeast1-a"
  boot_disk {
    initialize_params { image = "debian-cloud/debian-12" }
  }
  network_interface { subnetwork = google_compute_subnetwork.app.id }
}
resource "google_compute_router" "r" {
  name    = "r"
  network = google_compute_network.main.id
}
resource "google_compute_router_nat" "nat" {
  name                               = "nat"
  router                             = google_compute_router.r.name
  nat_ip_allocate_option             = "AUTO_ONLY"
  source_subnetwork_ip_ranges_to_nat = "ALL_SUBNETWORKS_ALL_IP_RANGES"
}
resource "google_compute_route" "egress" {
  name             = "egress"
  network          = google_compute_network.main.id
  dest_range       = "0.0.0.0/0"
  next_hop_gateway = "default-internet-gateway"
}
resource "google_sql_database_instance" "db" {
  name             = "db"
  database_version = "POSTGRES_16"
  settings {
    tier = "db-f1-micro"
    ip_configuration {
      ipv4_enabled = true
      authorized_networks {
        name  = "all"
        value = "0.0.0.0/0"
      }
    }
  }
}
resource "google_storage_bucket" "b" {
  name     = "demo-bucket"
  location = "ASIA"
}
resource "google_storage_bucket_iam_member" "public" {
  bucket = google_storage_bucket.b.name
  role   = "roles/storage.objectViewer"
  member = "allUsers"
}
resource "google_storage_bucket_iam_member" "app" {
  bucket = google_storage_bucket.b.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.app.email}"
}
resource "google_project_iam_member" "editor" {
  project = "demo-project"
  role    = "roles/editor"
  member  = "serviceAccount:${google_service_account.app.email}"
}
resource "google_cloud_run_v2_service" "api" {
  name     = "api"
  location = "asia-northeast1"
  ingress  = "INGRESS_TRAFFIC_ALL"
  template {
    service_account = google_service_account.app.email
    containers { image = "gcr.io/demo/api" }
  }
}
resource "google_cloud_run_v2_service_iam_member" "public" {
  name     = google_cloud_run_v2_service.api.name
  location = "asia-northeast1"
  role     = "roles/run.invoker"
  member   = "allUsers"
}
