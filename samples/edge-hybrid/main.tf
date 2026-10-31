# 図の検証用の合成サンプル: エッジとハイブリッド接続
# 入口が厚い構成（CloudFront + Lambda@Edge・Global Accelerator）、オンプレミスという「外」、
# PrivateLink（NLB + エンドポイントサービス）で別 VPC に公開する経路を確かめる。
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
  name = "edge"
  azs  = ["ap-northeast-1a", "ap-northeast-1c"]
}

module "web_vpc" {
  source = "../_shared/vpc"
  name   = "${local.name}-web"
  cidr   = "10.50.0.0/16"
  public = true
}

module "web_vpc_public" {
  source     = "../_shared/tier"
  name       = "${local.name}-web"
  tier       = "public"
  vpc_id     = module.web_vpc.vpc_id
  cidr       = module.web_vpc.cidr
  netnum     = 0
  azs        = local.azs
  public     = true
  igw_id     = module.web_vpc.igw_id
  create_nat = true
}

module "web_vpc_app" {
  source  = "../_shared/tier"
  name    = "${local.name}-web"
  tier    = "app"
  vpc_id  = module.web_vpc.vpc_id
  cidr    = module.web_vpc.cidr
  netnum  = 10
  azs     = local.azs
  nat_ids = module.web_vpc_public.nat_ids
}

module "web_vpc_data" {
  source = "../_shared/tier"
  name   = "${local.name}-web"
  tier   = "data"
  vpc_id = module.web_vpc.vpc_id
  cidr   = module.web_vpc.cidr
  netnum = 20
  azs    = local.azs
}

module "provider_vpc" {
  source = "../_shared/vpc"
  name   = "${local.name}-provider"
  cidr   = "10.51.0.0/16"
  public = false
}

module "provider_vpc_app" {
  source = "../_shared/tier"
  name   = "${local.name}-provider"
  tier   = "app"
  vpc_id = module.provider_vpc.vpc_id
  cidr   = module.provider_vpc.cidr
  netnum = 0
  azs    = local.azs
}

module "app" {
  source         = "../_shared/webapp"
  name           = local.name
  vpc_id         = module.web_vpc.vpc_id
  public_subnets = module.web_vpc_public.ids
  app_subnets    = module.web_vpc_app.ids
  data_subnets   = module.web_vpc_data.ids
}

# ---------- エッジ ----------

resource "aws_iam_role" "edge" {
  name = "${local.name}-edge"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = ["lambda.amazonaws.com", "edgelambda.amazonaws.com"] }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_lambda_function" "edge_auth" {
  provider      = aws.us_east_1
  function_name = "${local.name}-auth"
  role          = aws_iam_role.edge.arn
  runtime       = "nodejs20.x"
  handler       = "auth.handler"
  filename      = "${path.module}/../_shared/lambda.zip"
  publish       = true
}

resource "aws_wafv2_web_acl" "edge" {
  provider = aws.us_east_1
  name     = local.name
  scope    = "CLOUDFRONT"
  default_action {
    allow {}
  }
  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = local.name
    sampled_requests_enabled   = true
  }
}

resource "aws_s3_bucket" "static" {
  bucket = "${local.name}-static"
}

resource "aws_cloudfront_origin_access_control" "static" {
  name                              = local.name
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_s3_bucket_policy" "static" {
  bucket = aws_s3_bucket.static.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.static.arn}/*"
      Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.main.arn } }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "edge" {
  role       = aws_iam_role.edge.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_cloudfront_distribution" "main" {
  enabled    = true
  web_acl_id = aws_wafv2_web_acl.edge.arn
  origin {
    origin_id                = "static"
    domain_name              = aws_s3_bucket.static.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.static.id
  }
  origin {
    origin_id   = "alb"
    domain_name = module.app.alb_dns_name
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }
  default_cache_behavior {
    target_origin_id       = "static"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    forwarded_values {
      query_string = false
      cookies {
        forward = "none"
      }
    }
    lambda_function_association {
      event_type = "viewer-request"
      lambda_arn = aws_lambda_function.edge_auth.qualified_arn
    }
  }
  ordered_cache_behavior {
    path_pattern           = "/api/*"
    target_origin_id       = "alb"
    viewer_protocol_policy = "https-only"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    forwarded_values {
      query_string = true
      cookies {
        forward = "all"
      }
    }
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

# UDP を含むアプリ向けの別の入口
resource "aws_globalaccelerator_accelerator" "main" {
  name = local.name
}

resource "aws_globalaccelerator_listener" "main" {
  accelerator_arn = aws_globalaccelerator_accelerator.main.id
  protocol        = "TCP"
  port_range {
    from_port = 443
    to_port   = 443
  }
}

resource "aws_globalaccelerator_endpoint_group" "main" {
  listener_arn = aws_globalaccelerator_listener.main.id
  endpoint_configuration {
    endpoint_id = module.app.alb_arn
    weight      = 100
  }
}

# ---------- オンプレミス: Site-to-Site VPN と Direct Connect ----------

resource "aws_vpn_gateway" "main" {
  vpc_id = module.web_vpc.vpc_id
  tags   = { Name = "${local.name}-vgw" }
}

resource "aws_customer_gateway" "office" {
  bgp_asn    = 65000
  ip_address = "203.0.113.10"
  type       = "ipsec.1"
  tags       = { Name = "${local.name}-office" }
}

resource "aws_vpn_connection" "office" {
  vpn_gateway_id      = aws_vpn_gateway.main.id
  customer_gateway_id = aws_customer_gateway.office.id
  type                = "ipsec.1"
  static_routes_only  = true
}

resource "aws_vpn_connection_route" "office" {
  vpn_connection_id      = aws_vpn_connection.office.id
  destination_cidr_block = "192.168.0.0/16"
}

resource "aws_dx_gateway" "main" {
  name            = local.name
  amazon_side_asn = "64512"
}

resource "aws_dx_gateway_association" "main" {
  dx_gateway_id         = aws_dx_gateway.main.id
  associated_gateway_id = aws_vpn_gateway.main.id
}

resource "aws_ec2_client_vpn_endpoint" "admin" {
  server_certificate_arn = "arn:aws:acm:ap-northeast-1:123456789012:certificate/00000000-0000-0000-0000-000000000000"
  client_cidr_block      = "10.255.0.0/22"
  authentication_options {
    type                       = "certificate-authentication"
    root_certificate_chain_arn = "arn:aws:acm:ap-northeast-1:123456789012:certificate/00000000-0000-0000-0000-000000000001"
  }
  connection_log_options {
    enabled = false
  }
}

resource "aws_ec2_client_vpn_network_association" "admin" {
  client_vpn_endpoint_id = aws_ec2_client_vpn_endpoint.admin.id
  subnet_id              = module.web_vpc_app.ids[0]
}

# ---------- PrivateLink: provider VPC の社内 API を web VPC に公開する ----------

resource "aws_lb" "internal_api" {
  name               = "${local.name}-internal-api"
  load_balancer_type = "network"
  internal           = true
  subnets            = module.provider_vpc_app.ids
}

resource "aws_vpc_endpoint_service" "internal_api" {
  acceptance_required        = false
  network_load_balancer_arns = [aws_lb.internal_api.arn]
}

resource "aws_security_group" "consumer" {
  name   = "${local.name}-consumer"
  vpc_id = module.web_vpc.vpc_id
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["10.50.0.0/16"]
  }
}

resource "aws_vpc_endpoint" "internal_api" {
  vpc_id             = module.web_vpc.vpc_id
  service_name       = aws_vpc_endpoint_service.internal_api.service_name
  vpc_endpoint_type  = "Interface"
  subnet_ids         = module.web_vpc_app.ids
  security_group_ids = [aws_security_group.consumer.id]
}
