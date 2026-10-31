variable "vpc_id" {
  type = string
}

locals {
  subnets = {
    app  = "10.0.1.0/24"
    data = "10.0.2.0/24"
  }
}

resource "aws_subnet" "this" {
  for_each   = local.subnets
  vpc_id     = var.vpc_id
  cidr_block = each.value
}

output "subnet_ids" {
  value = { for k, s in aws_subnet.this : k => s.id }
}
