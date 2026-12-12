variable "web_sg" {}
variable "db_sg" {}
variable "subnets" {}
resource "aws_s3_bucket" "b" { bucket = "style-data" }
resource "aws_s3_bucket_policy" "b" {
  bucket = aws_s3_bucket.b.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = "*", Action = "s3:GetObject", Resource = "${aws_s3_bucket.b.arn}/*" }] })
}
resource "aws_iam_role" "web" {
  name               = "web-role"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_instance_profile" "web" {
  name = "web-profile"
  role = aws_iam_role.web.name
}
resource "aws_iam_role" "fn" {
  name               = "fn-role"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy" "wide" {
  role   = aws_iam_role.web.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "s3:*", Resource = [aws_s3_bucket.b.arn, "${aws_s3_bucket.b.arn}/*"] }] })
}
resource "aws_iam_role_policy" "star" {
  role   = aws_iam_role.fn.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "*", Resource = "*" }] })
}
resource "aws_instance" "web" {
  ami                         = "ami-12345678"
  instance_type               = "t3.micro"
  subnet_id                   = var.subnets[0]
  vpc_security_group_ids      = [var.web_sg]
  associate_public_ip_address = true
  iam_instance_profile        = aws_iam_instance_profile.web.name
  tags                        = { Name = "web" }
}
resource "aws_lambda_function" "fn" {
  function_name = "worker"
  role          = aws_iam_role.fn.arn
  handler       = "i.h"
  runtime       = "python3.12"
  s3_bucket     = "x"
  s3_key        = "y"
}
resource "aws_db_subnet_group" "g" {
  name       = "style-group"
  subnet_ids = [var.subnets[0], var.subnets[1]]
}
resource "aws_db_instance" "d" {
  identifier             = "main"
  engine                 = "postgres"
  instance_class         = "db.t3.micro"
  allocated_storage      = 20
  username               = "app"
  password               = "dummy-password"
  db_subnet_group_name   = aws_db_subnet_group.g.name
  vpc_security_group_ids = [var.db_sg]
  publicly_accessible    = true
  skip_final_snapshot    = true
}
