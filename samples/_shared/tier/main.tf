# 合成サンプルで共通に使うサブネットの層（AZ ごとのサブネットとルートテーブル）
# public = true なら igw_id を渡す。NAT を使う層は nat_ids を渡す。create_nat = true なら、この層に NAT を置く
terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

variable "name" {
  type = string
}

variable "tier" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "cidr" {
  type = string
}

variable "netnum" {
  description = "VPC の CIDR の中で、この層が使う番号の先頭"
  type        = number
}

variable "azs" {
  type = list(string)
}

variable "public" {
  type    = bool
  default = false
}

variable "igw_id" {
  type    = string
  default = null
}

variable "nat_ids" {
  type    = list(string)
  default = []
}

variable "create_nat" {
  type    = bool
  default = false
}

resource "aws_subnet" "this" {
  count             = length(var.azs)
  vpc_id            = var.vpc_id
  cidr_block        = cidrsubnet(var.cidr, 8, var.netnum + count.index)
  availability_zone = var.azs[count.index]
  tags              = { Name = "${var.name}-${var.tier}-${count.index}", Tier = var.tier }
}

resource "aws_route_table" "this" {
  count  = length(var.azs)
  vpc_id = var.vpc_id
  tags   = { Name = "${var.name}-${var.tier}-${count.index}" }
}

resource "aws_route_table_association" "this" {
  count          = length(var.azs)
  subnet_id      = aws_subnet.this[count.index].id
  route_table_id = aws_route_table.this[count.index].id
}

resource "aws_route" "igw" {
  count                  = var.public ? length(var.azs) : 0
  route_table_id         = aws_route_table.this[count.index].id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = var.igw_id
}

resource "aws_route" "nat" {
  count                  = var.create_nat ? 0 : length(var.nat_ids)
  route_table_id         = aws_route_table.this[count.index].id
  destination_cidr_block = "0.0.0.0/0"
  nat_gateway_id         = var.nat_ids[count.index]
}

resource "aws_eip" "nat" {
  count  = var.create_nat ? length(var.azs) : 0
  domain = "vpc"
}

resource "aws_nat_gateway" "this" {
  count         = var.create_nat ? length(var.azs) : 0
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.this[count.index].id
  tags          = { Name = "${var.name}-nat-${count.index}" }
}

output "ids" {
  value = aws_subnet.this[*].id
}

output "route_table_ids" {
  value = aws_route_table.this[*].id
}

output "nat_ids" {
  value = aws_nat_gateway.this[*].id
}
