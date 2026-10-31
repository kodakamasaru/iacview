# module の map の出力をキーで引く参照と、未確定のリソースポリシーの確度を確かめる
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

resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16"
}

module "net" {
  source = "./modules/net"
  vpc_id = aws_vpc.main.id
}

resource "aws_instance" "app" {
  ami           = "ami-12345678"
  instance_type = "t3.micro"
  subnet_id     = module.net.subnet_ids["app"]
}

resource "aws_sqs_queue" "jobs" {
  name = "module-output-jobs"
}

resource "aws_sns_topic" "events" {
  name = "module-output-events"
}

# SourceArn があるので、呼び出し元は確か
resource "aws_sqs_queue_policy" "jobs" {
  queue_url = aws_sqs_queue.jobs.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "sns.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = aws_sqs_queue.jobs.arn
      Condition = { ArnEquals = { "aws:SourceArn" = aws_sns_topic.events.arn } }
    }]
  })
}

resource "aws_sqs_queue" "audit" {
  name = "module-output-audit"
}

resource "aws_sqs_queue" "extra" {
  name = "module-output-extra"
}

# SourceArn が無いので、自分以外の参照を呼び出し元とみなす（実際は呼び出し元ではない）
resource "aws_sqs_queue_policy" "audit" {
  queue_url = aws_sqs_queue.audit.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "events.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = [aws_sqs_queue.audit.arn, aws_sqs_queue.extra.arn]
    }]
  })
}
