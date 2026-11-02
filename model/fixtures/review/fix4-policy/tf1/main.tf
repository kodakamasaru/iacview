terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
      version = "5.100.0"
    }
  }
}
provider "aws" {
  region = "ap-northeast-1"
  access_key = "x"
  secret_key = "y"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  skip_region_validation      = true
}
variable "readers" {
  type = list(string)
  default = ["*"]
}
variable "principal" {
  type = string
  default = "*"
}
variable "stmts" {
  type = map(any)
  default = { public = { actions = ["s3:GetObject"], identifiers = ["*"] } }
}
variable "sm" {
  type = map(string)
  sensitive = true
  default = { DB_PASS = "SENTINEL_MAP_VAR" }
}
# a: identifiers が var で JSON は未確定
resource "aws_s3_bucket" "a" {
  bucket = "case-a"
}
data "aws_iam_policy_document" "a" {
  statement {
    actions = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.a.arn}/*"]
    principals {
      type = "AWS"
      identifiers = var.readers
    }
  }
}
resource "aws_s3_bucket_policy" "a" {
  bucket = aws_s3_bucket.a.id
  policy = data.aws_iam_policy_document.a.json
}
# b: dynamic statement で JSON は未確定
resource "aws_s3_bucket" "b" {
  bucket = "case-b"
}
data "aws_iam_policy_document" "b" {
  dynamic "statement" {
    for_each = var.stmts
    content {
      actions = statement.value.actions
      resources = ["${aws_s3_bucket.b.arn}/*"]
      principals {
        type = "AWS"
        identifiers = statement.value.identifiers
      }
    }
  }
}
resource "aws_s3_bucket_policy" "b" {
  bucket = aws_s3_bucket.b.id
  policy = data.aws_iam_policy_document.b.json
}
# c: jsonencode で Principal が var
resource "aws_s3_bucket" "c" {
  bucket = "case-c"
}
resource "aws_s3_bucket_policy" "c" {
  bucket = aws_s3_bucket.c.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = var.principal
      Action = "s3:GetObject"
      Resource = "${aws_s3_bucket.c.arn}/*"
    }]
  })
}
# d: Deny の Principal "*" と、ロールへの Allow（よくある TLS 強制）
resource "aws_iam_role" "r" {
  name = "r"
  assume_role_policy = jsonencode({Version="2012-10-17",Statement=[{Effect="Allow",Action="sts:AssumeRole",Principal={Service="ec2.amazonaws.com"}}]})
}
resource "aws_s3_bucket" "d" {
  bucket = "case-d"
}
resource "aws_s3_bucket_policy" "d" {
  bucket = aws_s3_bucket.d.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Deny"
      Principal = "*"
      Action = "s3:*"
      Resource = [aws_s3_bucket.d.arn, "${aws_s3_bucket.d.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }, {
      Effect = "Allow"
      Principal = { AWS = aws_iam_role.r.arn }
      Action = "s3:GetObject"
      Resource = "${aws_s3_bucket.d.arn}/*"
    }]
  })
}
# e: 機密の map
resource "aws_iam_role" "l" {
  name = "l"
  assume_role_policy = jsonencode({Version="2012-10-17",Statement=[{Effect="Allow",Action="sts:AssumeRole",Principal={Service="lambda.amazonaws.com"}}]})
}
resource "aws_lambda_function" "e" {
  function_name = "e"
  role = aws_iam_role.l.arn
  filename = "x.zip"
  handler = "a.b"
  runtime = "nodejs20.x"
  environment {
    variables = sensitive({ API_KEY = "SENTINEL_MAP_LITERAL" })
  }
}
resource "aws_lambda_function" "e2" {
  function_name = "e2"
  role = aws_iam_role.l.arn
  filename = "x.zip"
  handler = "a.b"
  runtime = "nodejs20.x"
  environment {
    variables = var.sm
  }
}
resource "aws_db_instance" "f" {
  identifier = "f"
  engine = "postgres"
  instance_class = "db.t3.micro"
  allocated_storage = 20
  username = "admin"
  password = "SENTINEL_DB_PASSWORD"
}
resource "aws_ssm_parameter" "g" {
  name = "/x"
  type = "SecureString"
  value = "SENTINEL_SSM"
}
resource "aws_lambda_function" "plain" {
  function_name = "plain"
  role = aws_iam_role.l.arn
  filename = "x.zip"
  handler = "a.b"
  runtime = "nodejs20.x"
  environment {
    variables = { DB_PASSWORD = "SENTINEL_PLAIN_ENV" }
  }
}
