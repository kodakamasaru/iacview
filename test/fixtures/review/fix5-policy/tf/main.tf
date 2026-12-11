terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "5.100.0" }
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
variable "custom" {
  type    = string
  default = "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":\"*\",\"Action\":\"s3:GetObject\",\"Resource\":\"*\"}]}"
}
variable "admin" {
  type    = string
  default = "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"*\",\"Resource\":\"*\"}]}"
}
variable "extra" {
  type    = any
  default = [{ Effect = "Allow", Principal = "*", Action = "s3:GetObject", Resource = "*" }]
}
variable "p" {
  type    = string
  default = "*"
}
variable "readers" {
  type    = list(string)
  default = ["*"]
}
locals {
  assume = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "lambda.amazonaws.com" } }] })
  stmts  = [{ Effect = "Allow", Principal = "*", Action = "s3:GetObject", Resource = "*" }]
  stmt   = { Effect = "Allow", Principal = "*", Action = "s3:GetObject", Resource = "*" }
  admin  = [{ Effect = "Allow", Action = "*", Resource = "*" }]
}
resource "aws_iam_role" "r" {
  name               = "fix5-r"
  assume_role_policy = local.assume
}
data "aws_iam_policy_document" "role_only" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = [aws_iam_role.r.arn]
    }
  }
}
data "aws_iam_policy_document" "fixed" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["arn:aws:s3:::fix5-unused/*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::111111111111:root"]
    }
  }
}

# 基準: 確定した JSON
resource "aws_s3_bucket" "plain" { bucket = "fix5-plain" }
resource "aws_s3_bucket_policy" "plain" {
  bucket = aws_s3_bucket.plain.id
  policy = var.custom
}

# 1: モジュールの source_policy_documents に、呼び出し側の未確定の JSON と Deny の文書が混ざる
module "mixed" {
  source        = "./bucket-policy"
  bucket        = "fix5-mixed"
  attach_policy = true
  attach_deny   = true
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Principal = "*", Action = "s3:GetObject", Resource = "*" },
      { Effect = "Allow", Principal = { AWS = aws_iam_role.r.arn }, Action = "s3:PutObject", Resource = "*" },
    ]
  })
}
# 1: 確定した変数の JSON が未確定の Deny の文書に混ざる
module "mixed_var" {
  source        = "./bucket-policy"
  bucket        = "fix5-mixed-var"
  attach_policy = true
  attach_deny   = true
  policy        = var.custom
}
# 1: Deny だけ
module "deny_only" {
  source      = "./bucket-policy"
  bucket      = "fix5-deny-only"
  attach_deny = true
}

# 2: 確定した値と、別の枝の文書
resource "aws_s3_bucket" "cond" { bucket = "fix5-cond" }
resource "aws_s3_bucket_policy" "cond" {
  bucket = aws_s3_bucket.cond.id
  policy = var.custom != "" ? var.custom : data.aws_iam_policy_document.fixed.json
}
resource "aws_s3_bucket" "coalesce" { bucket = "fix5-coalesce" }
resource "aws_s3_bucket_policy" "coalesce" {
  bucket = aws_s3_bucket.coalesce.id
  policy = coalesce(var.custom, data.aws_iam_policy_document.fixed.json)
}
resource "aws_s3_bucket" "cond_pending" { bucket = "fix5-cond-pending" }
resource "aws_s3_bucket_policy" "cond_pending" {
  bucket = aws_s3_bucket.cond_pending.id
  policy = var.custom != "" ? var.custom : data.aws_iam_policy_document.role_only.json
}

# 3: 値が未確定で、読めない項が残る
resource "aws_s3_bucket" "concat_local" { bucket = "fix5-concat-local" }
resource "aws_s3_bucket_policy" "concat_local" {
  bucket = aws_s3_bucket.concat_local.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(local.stmts, [{
      Effect    = "Allow"
      Principal = { AWS = aws_iam_role.r.arn }
      Action    = "s3:PutObject"
      Resource  = "${aws_s3_bucket.concat_local.arn}/*"
    }])
  })
}
resource "aws_s3_bucket" "concat_var" { bucket = "fix5-concat-var" }
resource "aws_s3_bucket_policy" "concat_var" {
  bucket = aws_s3_bucket.concat_var.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([{
      Effect    = "Allow"
      Principal = { AWS = aws_iam_role.r.arn }
      Action    = "s3:PutObject"
      Resource  = "${aws_s3_bucket.concat_var.arn}/*"
    }], var.extra)
  })
}
resource "aws_s3_bucket" "element" { bucket = "fix5-element" }
resource "aws_s3_bucket_policy" "element" {
  bucket = aws_s3_bucket.element.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      local.stmt,
      {
        Effect    = "Allow"
        Principal = { AWS = aws_iam_role.r.arn }
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.element.arn}/*"
      },
    ]
  })
}
# 3: すべて書かれていて、読めない項が無い
resource "aws_s3_bucket" "written" { bucket = "fix5-written" }
resource "aws_s3_bucket_policy" "written" {
  bucket = aws_s3_bucket.written.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = aws_iam_role.r.arn }
      Action    = "s3:PutObject"
      Resource  = "${aws_s3_bucket.written.arn}/*"
    }]
  })
}

# 4: identifiers が丸ごと未確定
resource "aws_s3_bucket" "compact" { bucket = "fix5-compact" }
data "aws_iam_policy_document" "compact" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.compact.arn}/*"]
    principals {
      type        = "AWS"
      identifiers = compact([var.p, aws_iam_role.r.arn])
    }
  }
}
resource "aws_s3_bucket_policy" "compact" {
  bucket = aws_s3_bucket.compact.id
  policy = data.aws_iam_policy_document.compact.json
}
resource "aws_s3_bucket" "distinct" { bucket = "fix5-distinct" }
data "aws_iam_policy_document" "distinct" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.distinct.arn}/*"]
    principals {
      type        = "AWS"
      identifiers = distinct(concat(var.readers, [aws_iam_role.r.arn]))
    }
  }
}
resource "aws_s3_bucket_policy" "distinct" {
  bucket = aws_s3_bucket.distinct.id
  policy = data.aws_iam_policy_document.distinct.json
}

# 権限
resource "aws_s3_bucket" "data" { bucket = "fix5-data" }
resource "aws_iam_role" "concat" {
  name               = "fix5-concat"
  assume_role_policy = local.assume
}
resource "aws_iam_role_policy" "concat" {
  role = aws_iam_role.concat.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = concat([{ Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.data.arn}/*" }], local.admin)
  })
}
resource "aws_iam_role" "cond" {
  name               = "fix5-role-cond"
  assume_role_policy = local.assume
}
resource "aws_iam_role_policy" "cond" {
  role   = aws_iam_role.cond.id
  policy = var.admin != "" ? var.admin : data.aws_iam_policy_document.fixed.json
}
resource "aws_iam_role" "nested" {
  name               = "fix5-nested"
  assume_role_policy = local.assume
}
data "aws_iam_policy_document" "nested" {
  source_policy_documents = compact([data.aws_iam_policy_document.fixed.json, jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "*", Resource = aws_s3_bucket.data.arn }] })])
}
resource "aws_iam_role_policy" "nested" {
  role   = aws_iam_role.nested.id
  policy = data.aws_iam_policy_document.nested.json
}

# 文字列の名前の付け先
resource "aws_ecr_repository" "named" { name = "fix5-named" }
resource "aws_ecr_repository_policy" "named" {
  repository = "fix5-named"
  policy     = jsonencode({ Version = "2012-10-17", Statement = [{ Sid = "x", Effect = "Allow", Principal = "*", Action = ["ecr:BatchGetImage"] }] })
  depends_on = [aws_ecr_repository.named]
}
