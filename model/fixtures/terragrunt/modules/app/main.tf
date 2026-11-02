terraform {
  required_providers { aws = { source = "hashicorp/aws", version = "~> 5.0" } }
}
variable "subnet_id" { type = string }
variable "subnet_ids" { type = list(string) }
variable "sg_ids" { type = list(string) }
variable "role_arn" { type = string }
locals {
  sg_ids = var.sg_ids
}
resource "aws_instance" "web" {
  ami                         = "ami-12345678"
  instance_type               = "t3.micro"
  subnet_id                   = var.subnet_id
  vpc_security_group_ids      = local.sg_ids
  associate_public_ip_address = true
  tags                        = { Name = "tg-web" }
}
resource "aws_lambda_function" "fn" {
  function_name = "tg-worker"
  role          = var.role_arn
  handler       = "i.h"
  runtime       = "python3.12"
  s3_bucket     = "x"
  s3_key        = "y"
}
resource "aws_db_subnet_group" "g" {
  name       = "tg-group"
  subnet_ids = var.subnet_ids
}
resource "aws_db_instance" "d" {
  identifier             = "tg-main"
  engine                 = "postgres"
  instance_class         = "db.t3.micro"
  allocated_storage      = 20
  username               = "app"
  password               = "dummy-password"
  db_subnet_group_name   = aws_db_subnet_group.g.name
  vpc_security_group_ids = var.sg_ids
  publicly_accessible    = true
  skip_final_snapshot    = true
}
