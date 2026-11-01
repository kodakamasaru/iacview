variable "cidr" { type = string }
resource "aws_vpc" "main" {
  cidr_block = var.cidr
  tags       = { Name = "json-vpc" }
}
resource "aws_subnet" "a" {
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.0.1.0/24"
  tags       = { Name = "json-a" }
}
output "vpc_id" { value = aws_vpc.main.id }
output "subnet_id" { value = aws_subnet.a.id }
