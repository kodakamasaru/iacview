variable "name" { type = string }
variable "with_eip" { type = bool }
variable "vpc_id" { type = string }
variable "subnet_id" { type = string }
module "inner" {
  source    = "../inner"
  count     = 1
  name      = var.name
  with_eip  = var.with_eip
  vpc_id    = var.vpc_id
  subnet_id = var.subnet_id
}
