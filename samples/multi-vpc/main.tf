# 図の検証用の合成サンプル: 綺麗な構成の基準（messy と対で見比べる）
# 共有サービス・本番・開発の VPC 3 つを Transit Gateway でつなぐ。置き方は教科書どおり。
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

locals {
  name = "corp"
  azs  = ["ap-northeast-1a", "ap-northeast-1c", "ap-northeast-1d"]
}

module "shared" {
  source = "../_shared/vpc"
  name   = "${local.name}-shared"
  cidr   = "10.0.0.0/16"
  public = true
}

module "shared_public" {
  source     = "../_shared/tier"
  name       = "${local.name}-shared"
  tier       = "public"
  vpc_id     = module.shared.vpc_id
  cidr       = module.shared.cidr
  netnum     = 0
  azs        = local.azs
  public     = true
  igw_id     = module.shared.igw_id
  create_nat = true
}

module "shared_app" {
  source  = "../_shared/tier"
  name    = "${local.name}-shared"
  tier    = "app"
  vpc_id  = module.shared.vpc_id
  cidr    = module.shared.cidr
  netnum  = 10
  azs     = local.azs
  nat_ids = module.shared_public.nat_ids
}

module "shared_data" {
  source = "../_shared/tier"
  name   = "${local.name}-shared"
  tier   = "data"
  vpc_id = module.shared.vpc_id
  cidr   = module.shared.cidr
  netnum = 20
  azs    = local.azs
}

module "prod" {
  source = "../_shared/vpc"
  name   = "${local.name}-prod"
  cidr   = "10.1.0.0/16"
  public = true
}

module "prod_public" {
  source     = "../_shared/tier"
  name       = "${local.name}-prod"
  tier       = "public"
  vpc_id     = module.prod.vpc_id
  cidr       = module.prod.cidr
  netnum     = 0
  azs        = local.azs
  public     = true
  igw_id     = module.prod.igw_id
  create_nat = true
}

module "prod_app" {
  source  = "../_shared/tier"
  name    = "${local.name}-prod"
  tier    = "app"
  vpc_id  = module.prod.vpc_id
  cidr    = module.prod.cidr
  netnum  = 10
  azs     = local.azs
  nat_ids = module.prod_public.nat_ids
}

module "prod_data" {
  source = "../_shared/tier"
  name   = "${local.name}-prod"
  tier   = "data"
  vpc_id = module.prod.vpc_id
  cidr   = module.prod.cidr
  netnum = 20
  azs    = local.azs
}

module "dev" {
  source = "../_shared/vpc"
  name   = "${local.name}-dev"
  cidr   = "10.2.0.0/16"
  public = true
}

module "dev_public" {
  source     = "../_shared/tier"
  name       = "${local.name}-dev"
  tier       = "public"
  vpc_id     = module.dev.vpc_id
  cidr       = module.dev.cidr
  netnum     = 0
  azs        = local.azs
  public     = true
  igw_id     = module.dev.igw_id
  create_nat = true
}

module "dev_app" {
  source  = "../_shared/tier"
  name    = "${local.name}-dev"
  tier    = "app"
  vpc_id  = module.dev.vpc_id
  cidr    = module.dev.cidr
  netnum  = 10
  azs     = local.azs
  nat_ids = module.dev_public.nat_ids
}

module "dev_data" {
  source = "../_shared/tier"
  name   = "${local.name}-dev"
  tier   = "data"
  vpc_id = module.dev.vpc_id
  cidr   = module.dev.cidr
  netnum = 20
  azs    = local.azs
}

resource "aws_ec2_transit_gateway" "main" {
  description = "${local.name} hub"
  tags        = { Name = "${local.name}-tgw" }
}

resource "aws_ec2_transit_gateway_vpc_attachment" "shared" {
  transit_gateway_id = aws_ec2_transit_gateway.main.id
  vpc_id             = module.shared.vpc_id
  subnet_ids         = module.shared_app.ids
}

resource "aws_ec2_transit_gateway_vpc_attachment" "prod" {
  transit_gateway_id = aws_ec2_transit_gateway.main.id
  vpc_id             = module.prod.vpc_id
  subnet_ids         = module.prod_app.ids
}

resource "aws_ec2_transit_gateway_vpc_attachment" "dev" {
  transit_gateway_id = aws_ec2_transit_gateway.main.id
  vpc_id             = module.dev.vpc_id
  subnet_ids         = module.dev_app.ids
}

# 各 VPC の app 層から、社内の他の VPC へは Transit Gateway を通す
resource "aws_route" "shared_to_tgw" {
  count                  = length(local.azs)
  route_table_id         = module.shared_app.route_table_ids[count.index]
  destination_cidr_block = "10.0.0.0/8"
  transit_gateway_id     = aws_ec2_transit_gateway.main.id
}

resource "aws_route" "prod_to_tgw" {
  count                  = length(local.azs)
  route_table_id         = module.prod_app.route_table_ids[count.index]
  destination_cidr_block = "10.0.0.0/8"
  transit_gateway_id     = aws_ec2_transit_gateway.main.id
}

resource "aws_route" "dev_to_tgw" {
  count                  = length(local.azs)
  route_table_id         = module.dev_app.route_table_ids[count.index]
  destination_cidr_block = "10.0.0.0/8"
  transit_gateway_id     = aws_ec2_transit_gateway.main.id
}

module "prod_web" {
  source         = "../_shared/webapp"
  name           = "${local.name}-prod"
  vpc_id         = module.prod.vpc_id
  public_subnets = module.prod_public.ids
  app_subnets    = module.prod_app.ids
  data_subnets   = module.prod_data.ids
}

module "dev_web" {
  source         = "../_shared/webapp"
  name           = "${local.name}-dev"
  vpc_id         = module.dev.vpc_id
  public_subnets = module.dev_public.ids
  app_subnets    = module.dev_app.ids
  data_subnets   = module.dev_data.ids
}

# ---------- 共有サービス: 踏み台・VPC エンドポイント ----------

resource "aws_security_group" "bastion" {
  name   = "${local.name}-bastion"
  vpc_id = module.shared.vpc_id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["10.0.0.0/8"]
  }
}

resource "aws_iam_role" "bastion" {
  name = "${local.name}-bastion"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "bastion" {
  role       = aws_iam_role.bastion.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_instance_profile" "bastion" {
  name = "${local.name}-bastion"
  role = aws_iam_role.bastion.name
}

resource "aws_instance" "bastion" {
  ami                    = "ami-0123456789abcdef0"
  instance_type          = "t3.micro"
  iam_instance_profile   = aws_iam_instance_profile.bastion.name
  subnet_id              = module.shared_app.ids[0]
  vpc_security_group_ids = [aws_security_group.bastion.id]
  tags                   = { Name = "${local.name}-bastion" }
}

resource "aws_security_group" "endpoints" {
  name   = "${local.name}-endpoints"
  vpc_id = module.shared.vpc_id
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["10.0.0.0/8"]
  }
}

resource "aws_vpc_endpoint" "shared" {
  for_each            = toset(["ecr.api", "ecr.dkr", "secretsmanager", "logs"])
  vpc_id              = module.shared.vpc_id
  service_name        = "com.amazonaws.ap-northeast-1.${each.key}"
  vpc_endpoint_type   = "Interface"
  subnet_ids          = module.shared_app.ids
  security_group_ids  = [aws_security_group.endpoints.id]
  private_dns_enabled = false
}

resource "aws_ecr_repository" "app" {
  name = "${local.name}/app"
}
