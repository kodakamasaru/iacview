terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "5.100.0" }
  }
}
provider "aws" {
  region = "ap-northeast-1"
  access_key = "x"
  secret_key = "y"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  skip_region_validation      = true
}
resource "aws_ecs_task_definition" "t" {
  family = "t"
  container_definitions = jsonencode([{
    name  = "app"
    image = "nginx"
    environment = [
      { name = "DB_PASSWORD", value = "LEAK-ecs-ordered" },
      { value = "LEAK-ecs-reversed", name = "API_SECRET" },
      {
        name  = "AUTH_TOKEN"
        value = "LEAK-ecs-multiline"
      },
      {
        value = "LEAK-ecs-multi-rev"
        name  = "MYSQL_PASSWORD"
      },
    ]
  }])
}
resource "aws_lambda_function" "f" {
  function_name = "func-x"
  role          = "arn:aws:iam::111111111111:role/x"
  handler       = "i.h"
  runtime       = "nodejs20.x"
  filename      = "x.zip"
  environment {
    variables = {
      DB_PASSWORD = "LEAK-env-lit"
      "API_TOKEN" = "LEAK-env-quoted"
      SECRET_KEY  = <<EOT
LEAK-env-heredoc
EOT
      PGPASSWORD  = "pre-${var.x}-LEAK-env-tmpl"
      API_KEY     = "LEAK-env-apikey"
    }
  }
}
variable "x" {
  type = string
  default = "zz"
}
resource "aws_db_instance" "d" {
  identifier = "dbx"
  engine = "postgres"
  instance_class = "db.t3.micro"
  allocated_storage = 10
  username = "u"
  password = "LEAK-escaped\"quote-TAIL"
  skip_final_snapshot = true
}
