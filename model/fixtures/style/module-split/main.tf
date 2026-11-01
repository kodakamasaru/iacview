terraform {
  required_providers { aws = { source = "hashicorp/aws", version = "~> 5.0" } }
}
provider "aws" {
  region                      = "ap-northeast-1"
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  skip_region_validation      = true
}
module "net" { source = "./net" }
module "app" {
  source  = "./app"
  web_sg  = module.net.web_sg
  db_sg   = module.net.db_sg
  subnets = module.net.subnets
}
