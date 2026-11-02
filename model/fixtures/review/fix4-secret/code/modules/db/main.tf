variable "password" { type = string }
variable "note" {
  type      = string
  sensitive = true
}
variable "name" { type = string }
locals {
  password = var.password
}
resource "aws_db_instance" "this" {
  identifier        = var.name
  engine            = "postgres"
  instance_class    = "db.t3.micro"
  allocated_storage = 20
  username          = "admin"
  password          = local.password
}
resource "aws_ssm_parameter" "inner" {
  name  = "/inner"
  type  = "SecureString"
  value = jsonencode({
    dsn = "postgres://app:SENTINEL_IN_MODULE@${var.name}/app"
  })
}
resource "aws_ssm_parameter" "note" {
  name  = "/note"
  type  = "String"
  value = var.note
}
