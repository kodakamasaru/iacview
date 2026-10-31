# 図の検証用の合成サンプル: 最小（S3 が 1 つだけ。VPC も線も無い図が崩れないことを確かめる）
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

resource "aws_s3_bucket" "only" {
  bucket = "minimal-only"
}
