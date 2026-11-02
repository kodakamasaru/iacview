variable "name" { type = string }
variable "with_eip" { type = bool }
variable "vpc_id" { type = string }
variable "subnet_id" { type = string }
resource "aws_security_group" "this" {
  count  = 1
  name   = var.name
  vpc_id = var.vpc_id
  ingress {
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_instance" "this" {
  count                       = 1
  ami                         = "ami-0123456789abcdef0"
  instance_type               = "t3.micro"
  subnet_id                   = var.subnet_id
  associate_public_ip_address = false
  vpc_security_group_ids      = [aws_security_group.this[0].id]
}
resource "aws_eip" "this" {
  count    = var.with_eip ? 1 : 0
  instance = aws_instance.this[0].id
}
