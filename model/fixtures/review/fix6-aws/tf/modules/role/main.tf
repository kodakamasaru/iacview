variable "name" { type = string }
variable "managed" { type = string }
resource "aws_iam_role" "this" {
  count = 1
  name  = var.name
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "ec2.amazonaws.com" } }]
  })
}
resource "aws_iam_role_policy_attachment" "this" {
  count      = 1
  role       = aws_iam_role.this[0].name
  policy_arn = var.managed
}
resource "aws_sqs_queue" "this" {
  count = 1
  name  = var.name
}
# 値が未確定の JSON の中の x[0] を、ソースから読む
resource "aws_iam_role_policy" "own" {
  count = 1
  role  = aws_iam_role.this[0].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["sqs:SendMessage"], Resource = aws_sqs_queue.this[0].arn }]
  })
}
