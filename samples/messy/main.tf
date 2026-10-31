# 図の検証用の合成サンプル: 汚い構成（multi-vpc と対で見比べる）
# 「汚ければ汚く見える」を確かめるために、わざと次の問題を入れている。
#   置き方 : RDS / ElastiCache / Lambda を public に置く、同じアプリの EC2 が public と private の両方にある
#   境界   : ピアリング越しに別 VPC の DB を直接参照する
#   NW     : SG の 0.0.0.0/0・全ポート開放
#   IAM    : Resource "*"、AdministratorAccess、ARN の直書き
#   依存   : Lambda 同士の循環呼び出し、1 つの S3 にサービスが集中、孤立したロールとキュー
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
  name = "legacy"
  azs  = ["ap-northeast-1a", "ap-northeast-1c"]
  lambda_assume = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
  functions = ["orders", "billing", "notify", "report", "sync"]
  next_fn = {
    orders  = "billing"
    billing = "notify"
    notify  = "report"
    report  = "sync"
    sync    = "orders"
  }
}

module "main" {
  source = "../_shared/vpc"
  name   = "${local.name}-main"
  cidr   = "172.16.0.0/16"
  public = true
}

module "main_public" {
  source     = "../_shared/tier"
  name       = "${local.name}-main"
  tier       = "public"
  vpc_id     = module.main.vpc_id
  cidr       = module.main.cidr
  netnum     = 0
  azs        = local.azs
  public     = true
  igw_id     = module.main.igw_id
  create_nat = true
}

module "main_private" {
  source  = "../_shared/tier"
  name    = "${local.name}-main"
  tier    = "private"
  vpc_id  = module.main.vpc_id
  cidr    = module.main.cidr
  netnum  = 10
  azs     = local.azs
  nat_ids = module.main_public.nat_ids
}

module "partner" {
  source = "../_shared/vpc"
  name   = "${local.name}-partner"
  cidr   = "172.17.0.0/16"
  public = true
}

module "partner_public" {
  source = "../_shared/tier"
  name   = "${local.name}-partner"
  tier   = "public"
  vpc_id = module.partner.vpc_id
  cidr   = module.partner.cidr
  netnum = 0
  azs    = local.azs
  public = true
  igw_id = module.partner.igw_id
}

module "partner_private" {
  source = "../_shared/tier"
  name   = "${local.name}-partner"
  tier   = "private"
  vpc_id = module.partner.vpc_id
  cidr   = module.partner.cidr
  netnum = 10
  azs    = local.azs
}

resource "aws_vpc_peering_connection" "main_partner" {
  vpc_id      = module.main.vpc_id
  peer_vpc_id = module.partner.vpc_id
  auto_accept = true
}

resource "aws_route" "to_partner" {
  route_table_id            = module.main_private.route_table_ids[0]
  destination_cidr_block    = module.partner.cidr
  vpc_peering_connection_id = aws_vpc_peering_connection.main_partner.id
}

# どの通信にも使い回している全開放の SG
resource "aws_security_group" "wide_open" {
  name   = "${local.name}-wide-open"
  vpc_id = module.main.vpc_id
  ingress {
    from_port   = 0
    to_port     = 65535
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# ---------- 同じアプリの EC2 が public と private の両方にある ----------

resource "aws_instance" "app_public" {
  count                  = 2
  ami                    = "ami-0123456789abcdef0"
  instance_type          = "m5.large"
  iam_instance_profile   = aws_iam_instance_profile.ec2.name
  subnet_id              = module.main_public.ids[count.index]
  vpc_security_group_ids = [aws_security_group.wide_open.id]
  tags                   = { Name = "${local.name}-app-public-${count.index}" }
}

resource "aws_instance" "app_private" {
  count                  = 2
  ami                    = "ami-0123456789abcdef0"
  instance_type          = "m5.large"
  iam_instance_profile   = aws_iam_instance_profile.ec2.name
  subnet_id              = module.main_private.ids[count.index]
  vpc_security_group_ids = [aws_security_group.wide_open.id]
  tags                   = { Name = "${local.name}-app-private-${count.index}" }
}

resource "aws_lb" "app" {
  name            = "${local.name}-app"
  subnets         = module.main_public.ids
  security_groups = [aws_security_group.wide_open.id]
}

# ---------- DB とキャッシュが public にあって外部公開されている ----------

resource "aws_db_subnet_group" "public" {
  name       = "${local.name}-public"
  subnet_ids = module.main_public.ids
}

resource "aws_db_instance" "main" {
  identifier                  = "${local.name}-main"
  engine                      = "mysql"
  instance_class              = "db.m5.large"
  allocated_storage           = 100
  username                    = "admin"
  manage_master_user_password = true
  publicly_accessible         = true
  skip_final_snapshot         = true
  db_subnet_group_name        = aws_db_subnet_group.public.name
  vpc_security_group_ids      = [aws_security_group.wide_open.id]
}

resource "aws_elasticache_subnet_group" "public" {
  name       = "${local.name}-public"
  subnet_ids = module.main_public.ids
}

resource "aws_elasticache_cluster" "main" {
  cluster_id         = "${local.name}-cache"
  engine             = "redis"
  node_type          = "cache.t3.small"
  num_cache_nodes    = 1
  subnet_group_name  = aws_elasticache_subnet_group.public.name
  security_group_ids = [aws_security_group.wide_open.id]
}

# ---------- 別 VPC の DB をピアリング越しに直接参照する ----------

resource "aws_security_group" "partner_db" {
  name   = "${local.name}-partner-db"
  vpc_id = module.partner.vpc_id
  ingress {
    from_port   = 3306
    to_port     = 3306
    protocol    = "tcp"
    cidr_blocks = [module.main.cidr]
  }
}

resource "aws_db_subnet_group" "partner" {
  name       = "${local.name}-partner"
  subnet_ids = module.partner_private.ids
}

resource "aws_db_instance" "partner" {
  identifier                  = "${local.name}-partner"
  engine                      = "mysql"
  instance_class              = "db.t3.medium"
  allocated_storage           = 20
  username                    = "admin"
  manage_master_user_password = true
  skip_final_snapshot         = true
  db_subnet_group_name        = aws_db_subnet_group.partner.name
  vpc_security_group_ids      = [aws_security_group.partner_db.id]
}

# ---------- Lambda: public サブネットに置き、全員が全部の権限を持ち、循環して呼び合う ----------

resource "aws_lambda_function" "fn" {
  for_each      = toset(local.functions)
  function_name = "${local.name}-${each.key}"
  role          = aws_iam_role.chain[each.key].arn
  runtime       = "python3.12"
  handler       = "app.handler"
  filename      = "${path.module}/../_shared/lambda.zip"
  vpc_config {
    subnet_ids         = module.main_public.ids
    security_group_ids = [aws_security_group.wide_open.id]
  }
  environment {
    variables = {
      BUCKET     = aws_s3_bucket.everything.bucket
      DB_HOST    = aws_db_instance.main.address
      PARTNER_DB = aws_db_instance.partner.address
      NEXT_FN    = "${local.name}-${local.next_fn[each.key]}"
    }
  }
}

# 関数ごとのロールに、次の関数を呼ぶ権限を付ける（orders → billing → notify → report → sync → orders と循環する）
resource "aws_iam_role" "chain" {
  for_each           = toset(local.functions)
  name               = "${local.name}-${each.key}-chain"
  assume_role_policy = local.lambda_assume
}

resource "aws_iam_role_policy" "chain" {
  for_each = toset(local.functions)
  role     = aws_iam_role.chain[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["lambda:InvokeFunction"]
      Resource = aws_lambda_function.fn[local.next_fn[each.key]].arn
    }]
  })
}

# 手っ取り早く動かすために、全員に管理者権限も付けてしまっている
resource "aws_iam_role_policy_attachment" "admin" {
  for_each   = toset(local.functions)
  role       = aws_iam_role.chain[each.key].name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

resource "aws_iam_role_policy" "star" {
  for_each = toset(local.functions)
  role     = aws_iam_role.chain[each.key].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "*", Resource = "*" }]
  })
}

# ---------- 何でも入っている S3 と、直書きの ARN ----------

resource "aws_s3_bucket" "everything" {
  bucket = "${local.name}-everything"
}

resource "aws_s3_bucket_public_access_block" "everything" {
  bucket                  = aws_s3_bucket.everything.id
  block_public_acls       = false
  block_public_policy     = false
  ignore_public_acls      = false
  restrict_public_buckets = false
}

resource "aws_iam_role" "ec2" {
  name = "${local.name}-ec2"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_instance_profile" "ec2" {
  name = "${local.name}-ec2"
  role = aws_iam_role.ec2.name
}

resource "aws_iam_role_policy" "ec2_hardcoded" {
  role = aws_iam_role.ec2.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:*"], Resource = ["arn:aws:s3:::legacy-everything", "arn:aws:s3:::legacy-everything/*"] },
      { Effect = "Allow", Action = ["dynamodb:*"], Resource = "arn:aws:dynamodb:ap-northeast-1:123456789012:table/legacy-*" },
      { Effect = "Allow", Action = ["sqs:SendMessage"], Resource = "arn:aws:sqs:ap-northeast-1:999999999999:someone-elses-queue" },
    ]
  })
}

resource "aws_dynamodb_table" "sessions" {
  name         = "${local.name}-sessions"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"
  attribute {
    name = "id"
    type = "S"
  }
}

# ---------- 孤立: どこからも使われていない ----------

resource "aws_iam_role" "orphan" {
  name               = "${local.name}-orphan"
  assume_role_policy = local.lambda_assume
}

resource "aws_sqs_queue" "orphan" {
  name = "${local.name}-orphan"
}

resource "aws_sns_topic" "orphan" {
  name = "${local.name}-orphan"
}
