# 図の検証用の合成サンプル: 大規模（Lambda 120 個 + DynamoDB 30 個 + SQS 30 個を for_each で作る）
# 配置と線の計算の速さ、図の密度、1 点に線が集中したときの見え方を確かめる。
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
  name    = "platform"
  domains = [for i in range(30) : format("domain%02d", i)]
  # ドメインごとに api / worker / batch / sync の 4 関数を持つ
  roles     = ["api", "worker", "batch", "sync"]
  functions = merge([for d in local.domains : { for r in local.roles : "${d}-${r}" => { domain = d, role = r } }]...)
}

module "vpc" {
  source = "../_shared/vpc"
  name   = local.name
  cidr   = "10.60.0.0/16"
  public = true
}

module "vpc_public" {
  source     = "../_shared/tier"
  name       = local.name
  tier       = "public"
  vpc_id     = module.vpc.vpc_id
  cidr       = module.vpc.cidr
  netnum     = 0
  azs        = ["ap-northeast-1a", "ap-northeast-1c", "ap-northeast-1d"]
  public     = true
  igw_id     = module.vpc.igw_id
  create_nat = true
}

module "vpc_app" {
  source  = "../_shared/tier"
  name    = local.name
  tier    = "app"
  vpc_id  = module.vpc.vpc_id
  cidr    = module.vpc.cidr
  netnum  = 10
  azs     = ["ap-northeast-1a", "ap-northeast-1c", "ap-northeast-1d"]
  nat_ids = module.vpc_public.nat_ids
}

module "vpc_data" {
  source = "../_shared/tier"
  name   = local.name
  tier   = "data"
  vpc_id = module.vpc.vpc_id
  cidr   = module.vpc.cidr
  netnum = 20
  azs    = ["ap-northeast-1a", "ap-northeast-1c", "ap-northeast-1d"]
}

resource "aws_security_group" "fn" {
  name   = "${local.name}-fn"
  vpc_id = module.vpc.vpc_id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# 全関数が書き込む共有の監査バケットとイベントバス（線が 1 点に集中する）
resource "aws_s3_bucket" "audit" {
  bucket = "${local.name}-audit"
}

resource "aws_cloudwatch_event_bus" "shared" {
  name = local.name
}

resource "aws_dynamodb_table" "domain" {
  for_each     = toset(local.domains)
  name         = "${local.name}-${each.key}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"
  attribute {
    name = "id"
    type = "S"
  }
}

resource "aws_sqs_queue" "domain" {
  for_each = toset(local.domains)
  name     = "${local.name}-${each.key}"
}

resource "aws_iam_role" "fn" {
  for_each = local.functions
  name     = "${local.name}-${each.key}"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "fn" {
  for_each = local.functions
  role     = aws_iam_role.fn[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:PutItem"], Resource = aws_dynamodb_table.domain[each.value.domain].arn },
      { Effect = "Allow", Action = ["sqs:SendMessage"], Resource = aws_sqs_queue.domain[each.value.domain].arn },
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = "${aws_s3_bucket.audit.arn}/*" },
      { Effect = "Allow", Action = ["events:PutEvents"], Resource = aws_cloudwatch_event_bus.shared.arn },
    ]
  })
}

resource "aws_lambda_function" "fn" {
  for_each      = local.functions
  function_name = "${local.name}-${each.key}"
  role          = aws_iam_role.fn[each.key].arn
  runtime       = "python3.12"
  handler       = "${each.value.role}.handler"
  filename      = "${path.module}/../_shared/lambda.zip"
  vpc_config {
    subnet_ids         = module.vpc_app.ids
    security_group_ids = [aws_security_group.fn.id]
  }
  environment {
    variables = {
      TABLE = aws_dynamodb_table.domain[each.value.domain].name
      QUEUE = aws_sqs_queue.domain[each.value.domain].url
    }
  }
}

resource "aws_lambda_event_source_mapping" "worker" {
  for_each         = toset(local.domains)
  event_source_arn = aws_sqs_queue.domain[each.key].arn
  function_name    = aws_lambda_function.fn["${each.key}-worker"].arn
}
