terraform {
  required_providers { aws = { source = "hashicorp/aws", version = "5.100.0" } }
}
provider "aws" {
  region = "ap-northeast-1"
  access_key = "test"
  secret_key = "test"
  skip_credentials_validation = true
  skip_requesting_account_id = true
  skip_metadata_api_check = true
}
variable "actions" {
  type    = list(string)
  default = ["*"]
}
resource "aws_s3_bucket" "b" { bucket_prefix = "x" }
resource "aws_iam_role" "r1" {
  name = "r1"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role" "r2" {
  name = "r2"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role" "r3" {
  name = "r3"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
# Action = "*" だけの文 + ARN の未確定
resource "aws_iam_role_policy" "p1" {
  role = aws_iam_role.r1.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "*", Resource = "*" },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.b.arn}/*" },
    ]
  })
}
# Action が変数
resource "aws_iam_role_policy" "p2" {
  role = aws_iam_role.r2.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = var.actions, Resource = "*" },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.b.arn}/*" },
    ]
  })
}
# 全部 Action = "*" の単独文（Resource だけ未確定）
resource "aws_iam_role_policy" "p3" {
  role = aws_iam_role.r3.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "*", Resource = aws_s3_bucket.b.arn }]
  })
}
resource "aws_lambda_function" "fn" {
  function_name = "fn"
  role          = aws_iam_role.r1.arn
  handler       = "i.h"
  runtime       = "python3.12"
  s3_bucket     = "x"
  s3_key        = "y"
  publish       = true
  environment {
    variables = {
      DB_PASSWORD = "plain-hunter2"
    }
  }
}
resource "aws_lambda_alias" "live" {
  name             = "live"
  function_name    = aws_lambda_function.fn.function_name
  function_version = aws_lambda_function.fn.version
}
resource "aws_lambda_function_url" "u" {
  function_name      = aws_lambda_alias.live.function_name
  qualifier          = aws_lambda_alias.live.name
  authorization_type = "NONE"
}
resource "aws_lambda_function" "fn2" {
  function_name = "fn2"
  role          = aws_iam_role.r2.arn
  handler       = "i.h"
  runtime       = "python3.12"
  s3_bucket     = "x"
  s3_key        = "y"
}
resource "aws_lambda_function_url" "u2" {
  function_name      = aws_lambda_function.fn2.arn
  authorization_type = "NONE"
}
