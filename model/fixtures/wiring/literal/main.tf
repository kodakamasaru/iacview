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
resource "aws_iam_role" "fn" {
  name               = "fn-role"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy" "fn" {
  role   = "fn-role"
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ["dynamodb:PutItem"], Resource = "arn:aws:dynamodb:ap-northeast-1:123456789012:table/style-table" }] })
}
resource "aws_dynamodb_table" "tb" {
  name         = "style-table"
  hash_key     = "id"
  billing_mode = "PAY_PER_REQUEST"
  attribute {
    name = "id"
    type = "S"
  }
}
resource "aws_lambda_function" "worker" {
  function_name = "worker"
  role          = "arn:aws:iam::123456789012:role/fn-role"
  handler       = "i.h"
  runtime       = "python3.12"
  s3_bucket     = "x"
  s3_key        = "y"
  environment {
    variables = { TABLE = "style-table" }
  }
}
resource "aws_sqs_queue" "q" { name = "style-q" }
resource "aws_lambda_event_source_mapping" "m" {
  event_source_arn = "arn:aws:sqs:ap-northeast-1:123456789012:style-q"
  function_name    = "worker"
}
resource "aws_sns_topic" "t" { name = "style-t" }
resource "aws_sns_topic_subscription" "s" {
  topic_arn = "arn:aws:sns:ap-northeast-1:123456789012:style-t"
  protocol  = "sqs"
  endpoint  = "arn:aws:sqs:ap-northeast-1:123456789012:style-q"
}
resource "aws_cloudwatch_event_rule" "r" {
  name                = "style-rule"
  schedule_expression = "rate(1 hour)"
}
resource "aws_cloudwatch_event_target" "e" {
  rule = "style-rule"
  arn  = "arn:aws:lambda:ap-northeast-1:123456789012:function:worker"
}
resource "aws_lambda_permission" "events" {
  statement_id  = "events"
  action        = "lambda:InvokeFunction"
  function_name = "worker"
  principal     = "events.amazonaws.com"
  source_arn    = "arn:aws:events:ap-northeast-1:123456789012:rule/style-rule"
}
resource "aws_s3_bucket" "b" { bucket = "style-bucket" }
resource "aws_s3_bucket_notification" "n" {
  bucket = "style-bucket"
  topic {
    topic_arn = "arn:aws:sns:ap-northeast-1:123456789012:style-t"
    events    = ["s3:ObjectCreated:*"]
  }
}
resource "aws_cloudfront_distribution" "cdn" {
  enabled = true
  origin {
    domain_name = "style-bucket.s3.ap-northeast-1.amazonaws.com"
    origin_id   = "s3"
  }
  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "s3"
    viewer_protocol_policy = "redirect-to-https"
    forwarded_values {
      query_string = false
      cookies { forward = "none" }
    }
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate { cloudfront_default_certificate = true }
}
resource "aws_apigatewayv2_api" "api" {
  name          = "style-api"
  protocol_type = "HTTP"
}
resource "aws_apigatewayv2_integration" "i" {
  api_id           = aws_apigatewayv2_api.api.id
  integration_type = "AWS_PROXY"
  integration_uri  = "arn:aws:apigateway:ap-northeast-1:lambda:path/2015-03-31/functions/arn:aws:lambda:ap-northeast-1:123456789012:function:worker/invocations"
}
resource "aws_apigatewayv2_route" "r" {
  api_id    = aws_apigatewayv2_api.api.id
  route_key = "GET /"
  target    = "integrations/${aws_apigatewayv2_integration.i.id}"
}
