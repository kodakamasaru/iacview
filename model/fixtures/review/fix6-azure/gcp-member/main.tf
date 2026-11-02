# サービスアカウント以外のリソースを指す member の実 plan。ダミーの認証情報で plan だけを取る（apply しない）。
# GOOGLE_OAUTH_ACCESS_TOKEN=dummy HTTPS_PROXY=http://127.0.0.1:9 terraform plan -refresh=false -out=plan.out
terraform {
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "7.46.2"
    }
    google-beta = {
      source  = "hashicorp/google-beta"
      version = "7.46.2"
    }
  }
}

provider "google" {
  project = "demo-project"
  region  = "asia-northeast1"
}

provider "google-beta" {
  project = "demo-project"
  region  = "asia-northeast1"
}

resource "google_project_service_identity" "run" {
  provider = google-beta
  service  = "run.googleapis.com"
}

resource "google_kms_key_ring" "main" {
  name     = "main"
  location = "asia-northeast1"
}

resource "google_kms_crypto_key" "main" {
  name     = "main"
  key_ring = google_kms_key_ring.main.id
}

# binding: 値は未確定で、参照はサービスの ID
resource "google_kms_crypto_key_iam_binding" "decrypters" {
  crypto_key_id = google_kms_crypto_key.main.id
  role          = "roles/cloudkms.cryptoKeyDecrypter"
  members       = ["serviceAccount:${google_project_service_identity.run.email}"]
}

resource "google_storage_bucket" "assets" {
  name     = "demo-assets"
  location = "ASIA-NORTHEAST1"
}

# member: 属性そのものが member の形
resource "google_storage_bucket_iam_member" "viewer" {
  bucket = google_storage_bucket.assets.name
  role   = "roles/storage.objectViewer"
  member = google_project_service_identity.run.member
}

resource "google_cloud_run_v2_service" "api" {
  name                = "api"
  location            = "asia-northeast1"
  deletion_protection = false

  template {
    containers {
      image = "us-docker.pkg.dev/cloudrun/container/hello"
    }
  }
}

# 公開の判定: 参照先の属性は allUsers にならない
resource "google_cloud_run_v2_service_iam_member" "invoker" {
  name     = google_cloud_run_v2_service.api.name
  location = google_cloud_run_v2_service.api.location
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_project_service_identity.run.email}"
}

resource "google_bigquery_dataset" "events" {
  dataset_id = "events"
  location   = "asia-northeast1"
}

# 別のリソースの access
resource "google_bigquery_dataset_access" "reader" {
  dataset_id    = google_bigquery_dataset.events.dataset_id
  role          = "READER"
  user_by_email = google_project_service_identity.run.email
}

resource "google_service_account" "worker" {
  account_id = "worker"
}

resource "google_bigquery_dataset_access" "writer" {
  dataset_id    = google_bigquery_dataset.events.dataset_id
  role          = "WRITER"
  user_by_email = google_service_account.worker.email
}

# ブロックの access
resource "google_bigquery_dataset" "inline" {
  dataset_id = "inline"
  location   = "asia-northeast1"

  access {
    role          = "OWNER"
    user_by_email = "owner@example.com"
  }

  access {
    role          = "READER"
    user_by_email = google_service_account.worker.email
  }
}
