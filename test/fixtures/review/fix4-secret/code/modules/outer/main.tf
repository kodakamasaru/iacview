variable "secret" { type = string }
module "inner" {
  source = "../db"
  password = var.secret
  note     = "n"
  name     = "inner"
}
