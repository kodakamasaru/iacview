variable "name" { type = string }
variable "public" { type = bool }
variable "vpc_id" { type = string }
variable "subnets" { type = string }
variable "create" {
  type    = bool
  default = true
}
resource "aws_rds_cluster" "this" {
  count                  = var.create ? 1 : 0
  cluster_identifier     = var.name
  engine                 = "aurora-postgresql"
  master_username        = "root"
  manage_master_user_password = true
  db_subnet_group_name   = var.subnets
  vpc_security_group_ids = [aws_security_group.this[0].id]
  skip_final_snapshot    = true
}
resource "aws_rds_cluster_instance" "this" {
  count               = var.create ? 1 : 0
  identifier          = "${var.name}-1"
  cluster_identifier  = aws_rds_cluster.this[0].id
  engine              = "aurora-postgresql"
  instance_class      = "db.r6g.large"
  publicly_accessible = var.public
}
resource "aws_security_group" "this" {
  count  = var.create ? 1 : 0
  name   = var.name
  vpc_id = var.vpc_id
}
resource "aws_vpc_security_group_ingress_rule" "any" {
  count             = var.create ? 1 : 0
  security_group_id = aws_security_group.this[0].id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 5432
  to_port           = 5432
}
