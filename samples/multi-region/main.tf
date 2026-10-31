# 図の検証用の合成サンプル: マルチリージョン（東京が主、大阪が副）
# Region の枠が複数並ぶこと、リージョンをまたぐ線（レプリケーション・フェイルオーバー）を確かめる。
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region                      = "ap-northeast-1"
  access_key                  = "mock"
  secret_key                  = "mock"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}

provider "aws" {
  alias                       = "osaka"
  region                      = "ap-northeast-3"
  access_key                  = "mock"
  secret_key                  = "mock"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}

locals {
  name = "global"
}

module "tokyo_vpc" {
  source = "../_shared/vpc"
  name   = "${local.name}-tokyo"
  cidr   = "10.10.0.0/16"
  public = true
}

module "tokyo_vpc_public" {
  source     = "../_shared/tier"
  name       = "${local.name}-tokyo"
  tier       = "public"
  vpc_id     = module.tokyo_vpc.vpc_id
  cidr       = module.tokyo_vpc.cidr
  netnum     = 0
  azs        = ["ap-northeast-1a", "ap-northeast-1c"]
  public     = true
  igw_id     = module.tokyo_vpc.igw_id
  create_nat = true
}

module "tokyo_vpc_app" {
  source  = "../_shared/tier"
  name    = "${local.name}-tokyo"
  tier    = "app"
  vpc_id  = module.tokyo_vpc.vpc_id
  cidr    = module.tokyo_vpc.cidr
  netnum  = 10
  azs     = ["ap-northeast-1a", "ap-northeast-1c"]
  nat_ids = module.tokyo_vpc_public.nat_ids
}

module "tokyo_vpc_data" {
  source = "../_shared/tier"
  name   = "${local.name}-tokyo"
  tier   = "data"
  vpc_id = module.tokyo_vpc.vpc_id
  cidr   = module.tokyo_vpc.cidr
  netnum = 20
  azs    = ["ap-northeast-1a", "ap-northeast-1c"]
}

module "osaka_vpc" {
  source    = "../_shared/vpc"
  providers = { aws = aws.osaka }
  name      = "${local.name}-osaka"
  cidr      = "10.20.0.0/16"
  public    = true
}

module "osaka_vpc_public" {
  source     = "../_shared/tier"
  providers  = { aws = aws.osaka }
  name       = "${local.name}-osaka"
  tier       = "public"
  vpc_id     = module.osaka_vpc.vpc_id
  cidr       = module.osaka_vpc.cidr
  netnum     = 0
  azs        = ["ap-northeast-3a", "ap-northeast-3c"]
  public     = true
  igw_id     = module.osaka_vpc.igw_id
  create_nat = true
}

module "osaka_vpc_app" {
  source    = "../_shared/tier"
  providers = { aws = aws.osaka }
  name      = "${local.name}-osaka"
  tier      = "app"
  vpc_id    = module.osaka_vpc.vpc_id
  cidr      = module.osaka_vpc.cidr
  netnum    = 10
  azs       = ["ap-northeast-3a", "ap-northeast-3c"]
  nat_ids   = module.osaka_vpc_public.nat_ids
}

module "osaka_vpc_data" {
  source    = "../_shared/tier"
  providers = { aws = aws.osaka }
  name      = "${local.name}-osaka"
  tier      = "data"
  vpc_id    = module.osaka_vpc.vpc_id
  cidr      = module.osaka_vpc.cidr
  netnum    = 20
  azs       = ["ap-northeast-3a", "ap-northeast-3c"]
}

module "tokyo_app" {
  source         = "../_shared/webapp"
  name           = "${local.name}-tokyo"
  vpc_id         = module.tokyo_vpc.vpc_id
  public_subnets = module.tokyo_vpc_public.ids
  app_subnets    = module.tokyo_vpc_app.ids
  data_subnets   = module.tokyo_vpc_data.ids
}

module "osaka_app" {
  source         = "../_shared/webapp"
  providers      = { aws = aws.osaka }
  name           = "${local.name}-osaka"
  vpc_id         = module.osaka_vpc.vpc_id
  public_subnets = module.osaka_vpc_public.ids
  app_subnets    = module.osaka_vpc_app.ids
  data_subnets   = module.osaka_vpc_data.ids
}

# ---------- リージョンをまたぐ VPC ピアリング ----------

resource "aws_vpc_peering_connection" "cross_region" {
  vpc_id      = module.tokyo_vpc.vpc_id
  peer_vpc_id = module.osaka_vpc.vpc_id
  peer_region = "ap-northeast-3"
}

resource "aws_vpc_peering_connection_accepter" "cross_region" {
  provider                  = aws.osaka
  vpc_peering_connection_id = aws_vpc_peering_connection.cross_region.id
  auto_accept               = true
}

# ---------- S3 クロスリージョンレプリケーション ----------

resource "aws_s3_bucket" "tokyo" {
  bucket = "${local.name}-media-tokyo"
}

resource "aws_s3_bucket" "osaka" {
  provider = aws.osaka
  bucket   = "${local.name}-media-osaka"
}

resource "aws_s3_bucket_versioning" "tokyo" {
  bucket = aws_s3_bucket.tokyo.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_versioning" "osaka" {
  provider = aws.osaka
  bucket   = aws_s3_bucket.osaka.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_iam_role" "replication" {
  name = "${local.name}-replication"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "s3.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "replication" {
  role = aws_iam_role.replication.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetReplicationConfiguration", "s3:ListBucket"], Resource = aws_s3_bucket.tokyo.arn },
      { Effect = "Allow", Action = ["s3:GetObjectVersionForReplication"], Resource = "${aws_s3_bucket.tokyo.arn}/*" },
      { Effect = "Allow", Action = ["s3:ReplicateObject", "s3:ReplicateDelete"], Resource = "${aws_s3_bucket.osaka.arn}/*" },
    ]
  })
}

resource "aws_s3_bucket_replication_configuration" "tokyo" {
  depends_on = [aws_s3_bucket_versioning.tokyo]
  bucket     = aws_s3_bucket.tokyo.id
  role       = aws_iam_role.replication.arn
  rule {
    id     = "all"
    status = "Enabled"
    destination {
      bucket = aws_s3_bucket.osaka.arn
    }
  }
}

# ---------- DynamoDB グローバルテーブル ----------

resource "aws_dynamodb_table" "sessions" {
  name             = "${local.name}-sessions"
  billing_mode     = "PAY_PER_REQUEST"
  hash_key         = "id"
  stream_enabled   = true
  stream_view_type = "NEW_AND_OLD_IMAGES"
  attribute {
    name = "id"
    type = "S"
  }
  replica {
    region_name = "ap-northeast-3"
  }
}

# ---------- Aurora グローバルデータベース ----------

resource "aws_rds_global_cluster" "main" {
  global_cluster_identifier = "${local.name}-db"
  engine                    = "aurora-postgresql"
  engine_version            = "15.4"
}

resource "aws_db_subnet_group" "tokyo" {
  name       = "${local.name}-global-tokyo"
  subnet_ids = module.tokyo_vpc_data.ids
}

resource "aws_db_subnet_group" "osaka" {
  provider   = aws.osaka
  name       = "${local.name}-global-osaka"
  subnet_ids = module.osaka_vpc_data.ids
}

resource "aws_rds_cluster" "tokyo" {
  cluster_identifier        = "${local.name}-global-tokyo"
  engine                    = aws_rds_global_cluster.main.engine
  engine_version            = aws_rds_global_cluster.main.engine_version
  global_cluster_identifier = aws_rds_global_cluster.main.id
  master_username           = "app"
  master_password           = "mock-password-not-real"
  db_subnet_group_name      = aws_db_subnet_group.tokyo.name
  skip_final_snapshot       = true
}

resource "aws_rds_cluster" "osaka" {
  provider                  = aws.osaka
  cluster_identifier        = "${local.name}-global-osaka"
  engine                    = aws_rds_global_cluster.main.engine
  engine_version            = aws_rds_global_cluster.main.engine_version
  global_cluster_identifier = aws_rds_global_cluster.main.id
  db_subnet_group_name      = aws_db_subnet_group.osaka.name
  skip_final_snapshot       = true
  depends_on                = [aws_rds_cluster.tokyo]
}

# ---------- Route 53 のフェイルオーバーで入口を切り替える ----------

resource "aws_route53_zone" "main" {
  name = "global.example.com"
}

resource "aws_route53_health_check" "tokyo" {
  fqdn              = module.tokyo_app.alb_dns_name
  port              = 443
  type              = "HTTPS"
  failure_threshold = 3
  request_interval  = 30
}

resource "aws_route53_record" "primary" {
  zone_id         = aws_route53_zone.main.zone_id
  name            = "app.global.example.com"
  type            = "CNAME"
  ttl             = 60
  set_identifier  = "tokyo"
  records         = [module.tokyo_app.alb_dns_name]
  health_check_id = aws_route53_health_check.tokyo.id
  failover_routing_policy {
    type = "PRIMARY"
  }
}

resource "aws_route53_record" "secondary" {
  zone_id        = aws_route53_zone.main.zone_id
  name           = "app.global.example.com"
  type           = "CNAME"
  ttl            = 60
  set_identifier = "osaka"
  records        = [module.osaka_app.alb_dns_name]
  failover_routing_policy {
    type = "SECONDARY"
  }
}
