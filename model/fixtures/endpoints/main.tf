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
resource "aws_vpc" "v" { cidr_block = "10.0.0.0/16" }
resource "aws_subnet" "a" {
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.1.0/24"
}
resource "aws_subnet" "c" {
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.2.0/24"
}
resource "aws_security_group" "s" { vpc_id = aws_vpc.v.id }
resource "aws_opensearch_domain" "public" {
  domain_name    = "public"
  engine_version = "OpenSearch_2.11"
}
resource "aws_opensearch_domain" "vpc" {
  domain_name    = "invpc"
  engine_version = "OpenSearch_2.11"
  vpc_options {
    subnet_ids         = [aws_subnet.a.id]
    security_group_ids = [aws_security_group.s.id]
  }
}
resource "aws_iam_role" "eks" {
  name               = "eks"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "eks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_eks_cluster" "default" {
  name     = "default"
  role_arn = aws_iam_role.eks.arn
  vpc_config { subnet_ids = [aws_subnet.a.id, aws_subnet.c.id] }
}
resource "aws_eks_cluster" "private" {
  name     = "private"
  role_arn = aws_iam_role.eks.arn
  vpc_config {
    subnet_ids              = [aws_subnet.a.id, aws_subnet.c.id]
    endpoint_public_access  = false
    endpoint_private_access = true
  }
}
resource "aws_eks_cluster" "limited" {
  name     = "limited"
  role_arn = aws_iam_role.eks.arn
  vpc_config {
    subnet_ids          = [aws_subnet.a.id, aws_subnet.c.id]
    public_access_cidrs = ["203.0.113.0/24"]
  }
}
