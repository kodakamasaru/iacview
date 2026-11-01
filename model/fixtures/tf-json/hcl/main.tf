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
locals {
  web_sg = aws_security_group.web.id
}
module "net" {
  source = "./net"
  cidr   = "10.0.0.0/16"
}
resource "aws_security_group" "lb" {
  name   = "json-lb"
  vpc_id = module.net.vpc_id
}
resource "aws_security_group" "web" {
  name   = "json-web"
  vpc_id = module.net.vpc_id
  dynamic "ingress" {
    for_each = [80]
    content {
      from_port       = ingress.value
      to_port         = ingress.value
      protocol        = "tcp"
      security_groups = [aws_security_group.lb.id]
    }
  }
}
resource "aws_instance" "web" {
  ami                    = "ami-12345678"
  instance_type          = "t3.micro"
  subnet_id              = module.net.subnet_id
  vpc_security_group_ids = [local.web_sg]
  tags                   = { Name = "json-web" }
}
resource "aws_s3_bucket" "b" { bucket = "json-data" }
resource "aws_s3_bucket_policy" "b" {
  bucket = aws_s3_bucket.b.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = "*", Action = "s3:GetObject", Resource = "${aws_s3_bucket.b.arn}/*" }] })
}
