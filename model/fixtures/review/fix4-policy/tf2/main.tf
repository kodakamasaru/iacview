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
variable "actions" {
  type = list(string)
  default = ["s3:*"]
}
variable "stmts" {
  type = map(any)
  default = { rw = { actions = ["dynamodb:*"] } }
}
resource "aws_iam_role" "r1" {
  name = "r1"
  assume_role_policy = jsonencode({Version="2012-10-17",Statement=[{Effect="Allow",Action="sts:AssumeRole",Principal={Service="lambda.amazonaws.com"}}]})
}
resource "aws_iam_role" "r2" {
  name = "r2"
  assume_role_policy = jsonencode({Version="2012-10-17",Statement=[{Effect="Allow",Action="sts:AssumeRole",Principal={Service="lambda.amazonaws.com"}}]})
}
resource "aws_iam_role" "r3" {
  name = "r3"
  assume_role_policy = jsonencode({Version="2012-10-17",Statement=[{Effect="Allow",Action="sts:AssumeRole",Principal={Service="lambda.amazonaws.com"}}]})
}
resource "aws_iam_role" "r4" {
  name = "r4"
  assume_role_policy = jsonencode({Version="2012-10-17",Statement=[{Effect="Allow",Action="sts:AssumeRole",Principal={Service="lambda.amazonaws.com"}}]})
}
resource "aws_s3_bucket" "t" {
  bucket = "t"
}
resource "aws_dynamodb_table" "t" {
  name = "t"
  hash_key = "k"
  billing_mode = "PAY_PER_REQUEST"
  attribute {
    name = "k"
    type = "S"
  }
}
# 1: actions が var、JSON 未確定
data "aws_iam_policy_document" "p1" {
  statement {
    actions = var.actions
    resources = [aws_s3_bucket.t.arn]
  }
}
resource "aws_iam_role_policy" "p1" {
  role = aws_iam_role.r1.id
  policy = data.aws_iam_policy_document.p1.json
}
# 2: dynamic statement、JSON 未確定
data "aws_iam_policy_document" "p2" {
  dynamic "statement" {
    for_each = var.stmts
    content {
      actions = statement.value.actions
      resources = [aws_dynamodb_table.t.arn]
    }
  }
}
resource "aws_iam_role_policy" "p2" {
  role = aws_iam_role.r2.id
  policy = data.aws_iam_policy_document.p2.json
}
# 3: 全権限を var で（JSON は確定）
data "aws_iam_policy_document" "p3" {
  dynamic "statement" {
    for_each = var.stmts
    content {
      actions = ["*"]
      resources = ["*"]
    }
  }
}
resource "aws_iam_role_policy" "p3" {
  role = aws_iam_role.r3.id
  policy = data.aws_iam_policy_document.p3.json
}
# 4: 条件の resources、JSON 未確定
data "aws_iam_policy_document" "p4" {
  statement {
    actions = ["s3:GetObject"]
    resources = true ? [aws_s3_bucket.t.arn] : []
  }
}
resource "aws_iam_role_policy" "p4" {
  role = aws_iam_role.r4.id
  policy = data.aws_iam_policy_document.p4.json
}
# ACL の grant で AllUsers
resource "aws_s3_bucket" "acl" {
  bucket = "acl"
}
resource "aws_s3_bucket_acl" "acl" {
  bucket = aws_s3_bucket.acl.id
  access_control_policy {
    owner {
      id = "abc"
    }
    grant {
      grantee {
        type = "Group"
        uri = "http://acs.amazonaws.com/groups/global/AllUsers"
      }
      permission = "READ"
    }
  }
}
# HTTP API + カスタムドメイン
resource "aws_apigatewayv2_api" "h" {
  name = "h"
  protocol_type = "HTTP"
  disable_execute_api_endpoint = true
}
resource "aws_apigatewayv2_domain_name" "h" {
  domain_name = "api.example.com"
  domain_name_configuration {
    certificate_arn = "arn:aws:acm:ap-northeast-1:111111111111:certificate/x"
    endpoint_type = "REGIONAL"
    security_policy = "TLS_1_2"
  }
}
resource "aws_apigatewayv2_api_mapping" "h" {
  api_id = aws_apigatewayv2_api.h.id
  domain_name = aws_apigatewayv2_domain_name.h.id
  stage = "$default"
}
# KMS / ECR / Secrets の公開ポリシー
resource "aws_secretsmanager_secret" "s" {
  name = "s"
}
resource "aws_secretsmanager_secret_policy" "s" {
  secret_arn = aws_secretsmanager_secret.s.arn
  policy = jsonencode({Version="2012-10-17",Statement=[{Effect="Allow",Principal="*",Action="secretsmanager:GetSecretValue",Resource="*"}]})
}
resource "aws_ecr_repository" "e" {
  name = "e"
}
resource "aws_ecr_repository_policy" "e" {
  repository = aws_ecr_repository.e.name
  policy = jsonencode({Version="2012-10-17",Statement=[{Effect="Allow",Principal="*",Action="ecr:*"}]})
}
resource "aws_kms_key" "k" {
  policy = jsonencode({Version="2012-10-17",Statement=[{Effect="Allow",Principal="*",Action="kms:*",Resource="*"}]})
}
resource "aws_sns_topic" "st" {
  name = "st"
}
resource "aws_sns_topic_policy" "st" {
  arn = aws_sns_topic.st.arn
  policy = jsonencode({Version="2012-10-17",Statement=[{Effect="Allow",Principal="*",Action="sns:Publish",Resource=aws_sns_topic.st.arn}]})
}
