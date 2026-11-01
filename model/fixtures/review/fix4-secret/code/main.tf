terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "5.100.0"
    }
  }
}
provider "aws" {
  region                      = "ap-northeast-1"
  access_key                  = "x"
  secret_key                  = "y"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  skip_region_validation      = true
}
variable "db_password" {
  type      = string
  sensitive = true
  default   = "SENTINEL_VAR_DEFAULT"
}
variable "env" {
  type    = string
  default = "dev"
}
locals {
  via_local = "SENTINEL_LOCAL_${var.env}"
}
# 変数を経由して sensitive になる値
resource "aws_db_instance" "via_var" {
  identifier        = "via-var"
  engine            = "postgres"
  instance_class    = "db.t3.micro"
  allocated_storage = 20
  username          = "admin"
  password          = var.db_password
}
# for_each のインスタンス
resource "aws_ssm_parameter" "each" {
  for_each = {
    a = "SENTINEL_EACH_A-${var.env}"
    b = "SENTINEL_EACH_B-${var.env}"
  }
  name  = "/each/${each.key}"
  type  = "SecureString"
  value = each.value
}
# count のインスタンス
resource "aws_ssm_parameter" "counted" {
  count = 2
  name  = "/count/${count.index}"
  type  = "SecureString"
  value = join("-", ["SENTINEL_COUNT", var.env])
}
# モジュールの中のリソースと、引数を経由した値
module "db" {
  source   = "./modules/db"
  password = "SENTINEL_MODULE_ARG-${var.env}"
  note     = "SENTINEL_SENSITIVE_VAR-${var.env}"
  name     = "db"
}
# モジュールの for_each と 2 段の呼び出し
module "outer" {
  source = "./modules/outer"
  for_each = toset(["x"])
  secret = join("", ["SENTINEL_TWO_LEVELS", var.env])
}
# 中括弧の数が合わないヒアドキュメントの次のブロックは、前のコード片に混ざらない
resource "aws_ssm_parameter" "brace" {
  name  = "/brace"
  type  = "String"
  value = <<-EOT
    {
  EOT
}
resource "aws_ssm_parameter" "after_brace" {
  name  = "/after"
  type  = "SecureString"
  value = join("", ["SENTINEL_AFTER_BRACE", var.env])
}
# 式の形
resource "aws_secretsmanager_secret" "s" {
  name = "s"
}
resource "aws_secretsmanager_secret_version" "jsonencoded" {
  secret_id = aws_secretsmanager_secret.s.id
  secret_string = jsonencode({
    username = "app"
    dsn      = "postgres://app:SENTINEL_JSONENCODE@db.example.com/app"
  })
}
resource "aws_ssm_parameter" "heredoc" {
  name  = "/h"
  type  = "SecureString"
  value = <<-EOT
    host=db
    pass=SENTINEL_HEREDOC
  EOT
}
resource "aws_db_instance" "joined" {
  identifier        = "joined"
  engine            = "postgres"
  instance_class    = "db.t3.micro"
  allocated_storage = 20
  username          = "admin"
  password          = join("", ["SENTINEL", "_JOINED"])
}
# 属性名では分からない環境変数の map
variable "env_map" {
  type      = map(string)
  sensitive = true
  default   = { DB_DSN = "SENTINEL_MAP_VAR" }
}
resource "aws_iam_role" "fn" {
  name = "fn"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "lambda.amazonaws.com" } }] })
}
resource "aws_lambda_function" "literal_map" {
  function_name = "literal-map"
  role          = aws_iam_role.fn.arn
  filename      = "x.zip"
  handler       = "a.b"
  runtime       = "nodejs20.x"
  environment {
    variables = sensitive({ API_URL = "SENTINEL_MAP_LITERAL" })
  }
}
resource "aws_lambda_function" "var_map" {
  function_name = "var-map"
  role          = aws_iam_role.fn.arn
  filename      = "x.zip"
  handler       = "a.b"
  runtime       = "nodejs20.x"
  environment {
    variables = var.env_map
  }
}
# 伏せた式の中も、公開の読み取りには使う
resource "aws_s3_bucket" "site" {
  bucket = "site"
}
resource "aws_s3_bucket_policy" "site" {
  bucket = aws_s3_bucket.site.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = "*"
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.site.arn}/*"
    }]
  })
}
