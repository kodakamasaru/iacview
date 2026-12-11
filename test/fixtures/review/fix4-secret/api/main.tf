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
variable "cert" {
  type    = string
  default = "arn:aws:acm:ap-northeast-1:111111111111:certificate/x"
}
# HTTP API: 既定のエンドポイントを切って、カスタムドメインで公開
resource "aws_apigatewayv2_api" "mapped" {
  name                         = "mapped"
  protocol_type                = "HTTP"
  disable_execute_api_endpoint = true
}
resource "aws_apigatewayv2_domain_name" "mapped" {
  domain_name = "api.example.com"
  domain_name_configuration {
    certificate_arn = var.cert
    endpoint_type   = "REGIONAL"
    security_policy = "TLS_1_2"
  }
}
resource "aws_apigatewayv2_api_mapping" "mapped" {
  api_id      = aws_apigatewayv2_api.mapped.id
  domain_name = aws_apigatewayv2_domain_name.mapped.id
  stage       = "$default"
}
# HTTP API: カスタムドメインが無い
resource "aws_apigatewayv2_api" "closed" {
  name                         = "closed"
  protocol_type                = "HTTP"
  disable_execute_api_endpoint = true
}
# REST API: 既定のエンドポイントを切って、カスタムドメインで公開
resource "aws_api_gateway_rest_api" "mapped" {
  name                         = "mapped"
  disable_execute_api_endpoint = true
}
resource "aws_api_gateway_domain_name" "mapped" {
  domain_name              = "rest.example.com"
  regional_certificate_arn = var.cert
  endpoint_configuration {
    types = ["REGIONAL"]
  }
}
resource "aws_api_gateway_base_path_mapping" "mapped" {
  api_id      = aws_api_gateway_rest_api.mapped.id
  domain_name = aws_api_gateway_domain_name.mapped.domain_name
}
# REST API を、HTTP API の対応づけでカスタムドメインに結ぶ
resource "aws_api_gateway_rest_api" "crossed" {
  name                         = "crossed"
  disable_execute_api_endpoint = true
}
resource "aws_api_gateway_domain_name" "crossed" {
  domain_name              = "crossed.example.com"
  regional_certificate_arn = var.cert
  endpoint_configuration {
    types = ["REGIONAL"]
  }
}
resource "aws_apigatewayv2_api_mapping" "crossed" {
  api_id      = aws_api_gateway_rest_api.crossed.id
  domain_name = aws_api_gateway_domain_name.crossed.domain_name
  stage       = "default"
}
# PRIVATE のカスタムドメインは公開しない
resource "aws_api_gateway_rest_api" "private_domain" {
  name                         = "private-domain"
  disable_execute_api_endpoint = true
}
resource "aws_api_gateway_domain_name" "private_domain" {
  domain_name     = "private.example.com"
  certificate_arn = var.cert
  endpoint_configuration {
    types = ["PRIVATE"]
  }
}
resource "aws_api_gateway_base_path_mapping" "private_domain" {
  api_id      = aws_api_gateway_rest_api.private_domain.id
  domain_name = aws_api_gateway_domain_name.private_domain.domain_name
}
# ドメインがこの plan の外にあり、読めない
variable "outside" {
  type    = string
  default = "outside.example.com"
}
resource "aws_api_gateway_rest_api" "outside" {
  name                         = "outside"
  disable_execute_api_endpoint = true
}
resource "aws_api_gateway_base_path_mapping" "outside" {
  api_id      = aws_api_gateway_rest_api.outside.id
  domain_name = var.outside
}
