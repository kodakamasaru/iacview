# 図の検証用の合成サンプル: EC サイト + データ分析基盤（いろいろなサービスを組み合わせた大きめの構成）
# 実在のインフラではない。infralens の配置・線の引き方を大きな構成で確かめるために書いたもの。
# plan を取るだけなので、ダミーの認証情報で AWS API を呼ばずに plan できるようにしている。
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

# CloudFront 用の WAF と証明書は us-east-1 に作る
provider "aws" {
  alias                       = "us_east_1"
  region                      = "us-east-1"
  access_key                  = "mock"
  secret_key                  = "mock"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}

locals {
  name       = "shop"
  account_id = "123456789012"
  region     = "ap-northeast-1"
  azs        = ["ap-northeast-1a", "ap-northeast-1c"]
}
