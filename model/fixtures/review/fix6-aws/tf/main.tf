# for_each / count のモジュールの中の x[0] の参照と、plan の外の ARN を書いた権限。plan だけを取る
terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = ">= 5.0" }
  }
}
provider "aws" {
  region                      = "ap-northeast-1"
  access_key                  = "dummy"
  secret_key                  = "dummy"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  skip_region_validation      = true
}

resource "aws_vpc" "main" { cidr_block = "10.0.0.0/16" }
resource "aws_internet_gateway" "main" { vpc_id = aws_vpc.main.id }
resource "aws_subnet" "public" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.${count.index}.0/24"
  availability_zone = "ap-northeast-1${count.index == 0 ? "a" : "c"}"
}
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}
resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}
resource "aws_db_subnet_group" "main" {
  name       = "fix6"
  subnet_ids = aws_subnet.public[*].id
}

# 同じ呼び出しの a は公開、b は非公開。b が a の相手に混ざると公開になる
module "db" {
  source   = "./modules/db"
  for_each = { a = true, b = false }
  name     = "fix6-${each.key}"
  public   = each.value
  vpc_id   = aws_vpc.main.id
  subnets  = aws_db_subnet_group.main.name
}
module "bucket" {
  source   = "./modules/bucket"
  for_each = { a = "*", b = "arn:aws:iam::111111111111:root" }
  name     = "fix6-${each.key}"
  reader   = each.value
}
module "role" {
  source   = "./modules/role"
  for_each = { a = "arn:aws:iam::aws:policy/AdministratorAccess", b = "arn:aws:iam::aws:policy/ReadOnlyAccess" }
  name     = "fix6-${each.key}"
  managed  = each.value
}
module "outer" {
  source    = "./modules/outer"
  for_each  = toset(["a", "b"])
  name      = "fix6-${each.key}"
  with_eip  = each.key == "a"
  vpc_id    = aws_vpc.main.id
  subnet_id = aws_subnet.public[0].id
}
module "counted" {
  source   = "./modules/bucket"
  count    = 2
  name     = "fix6-counted-${count.index}"
  reader   = count.index == 0 ? "*" : "arn:aws:iam::111111111111:root"
}

# plan の外の対象
resource "aws_s3_bucket" "own" { bucket = "fix6-own" }
resource "aws_iam_role" "app" {
  name = "fix6-app"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "lambda.amazonaws.com" } }]
  })
}
resource "aws_iam_role_policy" "known" {
  role = aws_iam_role.app.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "sts:AssumeRole", Resource = "arn:aws:iam::111111111111:role/admin" },
      { Effect = "Allow", Action = "logs:*", Resource = "arn:aws:logs:us-east-1:222222222222:log-group:shared:*" },
      { Effect = "Allow", Action = "dynamodb:GetItem", Resource = ["arn:aws:dynamodb:us-east-1:222222222222:table/other", "arn:aws:s3:::fix6-own"] },
      { Effect = "Deny", Action = "s3:*", Resource = "arn:aws:s3:::denied/*" },
    ]
  })
}
# 値が未確定の JSON。ソースから読む
resource "aws_iam_role_policy" "pending" {
  role = aws_iam_role.app.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject"], Resource = [aws_s3_bucket.own.arn, "arn:aws:s3:::partner/*"] },
      { Effect = "Allow", Action = ["sqs:SendMessage"], Resource = "arn:aws:sqs:us-east-1:222222222222:jobs" },
    ]
  })
}
# data の文書。json が未確定
data "aws_iam_policy_document" "pending" {
  statement {
    actions   = ["kms:Decrypt"]
    resources = [aws_s3_bucket.own.arn, "arn:aws:kms:us-east-1:222222222222:key/abc"]
  }
}
resource "aws_iam_role_policy" "document" {
  role   = aws_iam_role.app.id
  policy = data.aws_iam_policy_document.pending.json
}
