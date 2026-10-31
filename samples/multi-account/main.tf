# 図の検証用の合成サンプル: マルチアカウント（network / workload / security を assume_role で分ける）
# アカウントの枠、アカウントをまたぐ権限（assume role・バケットポリシー）を確かめる。
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

locals {
  name = "org"
  accounts = {
    network  = "111111111111"
    workload = "222222222222"
    security = "333333333333"
  }
  azs = ["ap-northeast-1a", "ap-northeast-1c"]
}

provider "aws" {
  alias                       = "network"
  region                      = "ap-northeast-1"
  access_key                  = "mock"
  secret_key                  = "mock"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  assume_role {
    role_arn = "arn:aws:iam::111111111111:role/terraform"
  }
}

provider "aws" {
  alias                       = "workload"
  region                      = "ap-northeast-1"
  access_key                  = "mock"
  secret_key                  = "mock"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  assume_role {
    role_arn = "arn:aws:iam::222222222222:role/terraform"
  }
}

provider "aws" {
  alias                       = "security"
  region                      = "ap-northeast-1"
  access_key                  = "mock"
  secret_key                  = "mock"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  assume_role {
    role_arn = "arn:aws:iam::333333333333:role/terraform"
  }
}

# ---------- network アカウント: 出口の VPC と Transit Gateway を持ち、RAM で共有する ----------

module "egress" {
  source    = "../_shared/vpc"
  providers = { aws = aws.network }
  name      = "${local.name}-egress"
  cidr      = "10.100.0.0/16"
  public    = true
}

module "egress_public" {
  source     = "../_shared/tier"
  providers  = { aws = aws.network }
  name       = "${local.name}-egress"
  tier       = "public"
  vpc_id     = module.egress.vpc_id
  cidr       = module.egress.cidr
  netnum     = 0
  azs        = local.azs
  public     = true
  igw_id     = module.egress.igw_id
  create_nat = true
}

module "egress_tgw" {
  source    = "../_shared/tier"
  providers = { aws = aws.network }
  name      = "${local.name}-egress"
  tier      = "tgw"
  vpc_id    = module.egress.vpc_id
  cidr      = module.egress.cidr
  netnum    = 10
  azs       = local.azs
  nat_ids   = module.egress_public.nat_ids
}

resource "aws_ec2_transit_gateway" "main" {
  provider                       = aws.network
  auto_accept_shared_attachments = "enable"
  tags                           = { Name = "${local.name}-tgw" }
}

resource "aws_ec2_transit_gateway_vpc_attachment" "egress" {
  provider           = aws.network
  transit_gateway_id = aws_ec2_transit_gateway.main.id
  vpc_id             = module.egress.vpc_id
  subnet_ids         = module.egress_tgw.ids
}

resource "aws_ram_resource_share" "tgw" {
  provider                  = aws.network
  name                      = "${local.name}-tgw"
  allow_external_principals = false
}

resource "aws_ram_resource_association" "tgw" {
  provider           = aws.network
  resource_share_arn = aws_ram_resource_share.tgw.arn
  resource_arn       = aws_ec2_transit_gateway.main.arn
}

resource "aws_ram_principal_association" "workload" {
  provider           = aws.network
  resource_share_arn = aws_ram_resource_share.tgw.arn
  principal          = local.accounts.workload
}

# ---------- workload アカウント: アプリと VPC ----------

module "workload" {
  source    = "../_shared/vpc"
  providers = { aws = aws.workload }
  name      = "${local.name}-workload"
  cidr      = "10.101.0.0/16"
  public    = true
}

module "workload_public" {
  source    = "../_shared/tier"
  providers = { aws = aws.workload }
  name      = "${local.name}-workload"
  tier      = "public"
  vpc_id    = module.workload.vpc_id
  cidr      = module.workload.cidr
  netnum    = 0
  azs       = local.azs
  public    = true
  igw_id    = module.workload.igw_id
}

module "workload_app" {
  source    = "../_shared/tier"
  providers = { aws = aws.workload }
  name      = "${local.name}-workload"
  tier      = "app"
  vpc_id    = module.workload.vpc_id
  cidr      = module.workload.cidr
  netnum    = 10
  azs       = local.azs
}

module "workload_data" {
  source    = "../_shared/tier"
  providers = { aws = aws.workload }
  name      = "${local.name}-workload"
  tier      = "data"
  vpc_id    = module.workload.vpc_id
  cidr      = module.workload.cidr
  netnum    = 20
  azs       = local.azs
}

resource "aws_ec2_transit_gateway_vpc_attachment" "workload" {
  provider           = aws.workload
  transit_gateway_id = aws_ec2_transit_gateway.main.id
  vpc_id             = module.workload.vpc_id
  subnet_ids         = module.workload_app.ids
}

# app 層の外向きの通信は、network アカウントの出口 VPC を通す
resource "aws_route" "workload_to_tgw" {
  provider               = aws.workload
  count                  = length(local.azs)
  route_table_id         = module.workload_app.route_table_ids[count.index]
  destination_cidr_block = "0.0.0.0/0"
  transit_gateway_id     = aws_ec2_transit_gateway.main.id
}

module "app" {
  source         = "../_shared/webapp"
  providers      = { aws = aws.workload }
  name           = "${local.name}-workload"
  vpc_id         = module.workload.vpc_id
  public_subnets = module.workload_public.ids
  app_subnets    = module.workload_app.ids
  data_subnets   = module.workload_data.ids
}

# workload のタスクが、security アカウントの KMS キーと監査バケットを使う（アカウントをまたぐ権限）
resource "aws_iam_role_policy" "cross_account" {
  provider = aws.workload
  role     = module.app.task_role_name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = "${aws_s3_bucket.audit.arn}/*" },
      { Effect = "Allow", Action = ["kms:Encrypt", "kms:GenerateDataKey"], Resource = aws_kms_key.audit.arn },
      { Effect = "Allow", Action = ["sts:AssumeRole"], Resource = aws_iam_role.reader.arn },
    ]
  })
}

# ---------- security アカウント: 監査ログの集約 ----------

resource "aws_kms_key" "audit" {
  provider    = aws.security
  description = "${local.name} audit"
}

resource "aws_s3_bucket" "audit" {
  provider = aws.security
  bucket   = "${local.name}-audit"
}

resource "aws_s3_bucket_policy" "audit" {
  provider = aws.security
  bucket   = aws_s3_bucket.audit.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${local.accounts.workload}:root" }
      Action    = ["s3:PutObject"]
      Resource  = "${aws_s3_bucket.audit.arn}/*"
    }]
  })
}

# workload アカウントから引き受けるロール
resource "aws_iam_role" "reader" {
  provider = aws.security
  name     = "${local.name}-audit-reader"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${local.accounts.workload}:root" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "reader" {
  provider = aws.security
  role     = aws_iam_role.reader.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["s3:GetObject"], Resource = "${aws_s3_bucket.audit.arn}/*" }]
  })
}
