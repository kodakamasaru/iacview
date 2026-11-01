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
resource "aws_vpc" "v_zz" {
  cidr_block = "10.0.0.0/16"
  tags       = { Name = "style-vpc" }
}
resource "aws_internet_gateway" "i_zz" { vpc_id = aws_vpc.v_zz.id }
resource "aws_subnet" "a_zz" {
  vpc_id     = aws_vpc.v_zz.id
  cidr_block = "10.0.1.0/24"
  tags       = { Name = "style-a" }
}
resource "aws_subnet" "c_zz" {
  vpc_id     = aws_vpc.v_zz.id
  cidr_block = "10.0.2.0/24"
  tags       = { Name = "style-c" }
}
resource "aws_route_table" "pub_zz" {
  vpc_id = aws_vpc.v_zz.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.i_zz.id
  }
}
resource "aws_route_table_association" "a_zz" {
  subnet_id      = aws_subnet.a_zz.id
  route_table_id = aws_route_table.pub_zz.id
}
resource "aws_route_table_association" "c_zz" {
  subnet_id      = aws_subnet.c_zz.id
  route_table_id = aws_route_table.pub_zz.id
}
resource "aws_security_group" "web_zz" {
  name   = "style-web"
  vpc_id = aws_vpc.v_zz.id
  ingress {
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_security_group" "db_zz" {
  name   = "style-db"
  vpc_id = aws_vpc.v_zz.id
  ingress {
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_s3_bucket" "b_zz" { bucket = "style-data" }
resource "aws_s3_bucket_policy" "b_zz" {
  bucket = aws_s3_bucket.b_zz.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = "*", Action = "s3:GetObject", Resource = "${aws_s3_bucket.b_zz.arn}/*" }] })
}
resource "aws_iam_role" "web_zz" {
  name               = "web-role"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_instance_profile" "web_zz" {
  name = "web-profile"
  role = aws_iam_role.web_zz.name
}
resource "aws_iam_role" "fn_zz" {
  name               = "fn-role"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy" "wide_zz" {
  role   = aws_iam_role.web_zz.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "s3:*", Resource = [aws_s3_bucket.b_zz.arn, "${aws_s3_bucket.b_zz.arn}/*"] }] })
}
resource "aws_iam_role_policy" "star_zz" {
  role   = aws_iam_role.fn_zz.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "*", Resource = "*" }] })
}
resource "aws_instance" "web_zz" {
  ami                         = "ami-12345678"
  instance_type               = "t3.micro"
  subnet_id                   = aws_subnet.a_zz.id
  vpc_security_group_ids      = [aws_security_group.web_zz.id]
  associate_public_ip_address = true
  iam_instance_profile        = aws_iam_instance_profile.web_zz.name
  tags                        = { Name = "web" }
}
resource "aws_lambda_function" "fn_zz" {
  function_name = "worker"
  role          = aws_iam_role.fn_zz.arn
  handler       = "i.h"
  runtime       = "python3.12"
  s3_bucket     = "x"
  s3_key        = "y"
}
resource "aws_db_subnet_group" "g_zz" {
  name       = "style-group"
  subnet_ids = [aws_subnet.a_zz.id, aws_subnet.c_zz.id]
}
resource "aws_db_instance" "d_zz" {
  identifier             = "main"
  engine                 = "postgres"
  instance_class         = "db.t3.micro"
  allocated_storage      = 20
  username               = "app"
  password               = "dummy-password"
  db_subnet_group_name   = aws_db_subnet_group.g_zz.name
  vpc_security_group_ids = [aws_security_group.db_zz.id]
  publicly_accessible    = true
  skip_final_snapshot    = true
}
