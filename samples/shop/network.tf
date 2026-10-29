# VPC: public（ALB・NAT）/ app（ECS・VPC 内の Lambda）/ data（Aurora・Redis・OpenSearch）の 3 層 × 2 AZ
resource "aws_vpc" "main" {
  cidr_block           = "10.20.0.0/16"
  enable_dns_hostnames = true
  tags                 = { Name = "${local.name}-vpc" }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${local.name}-igw" }
}

resource "aws_subnet" "public" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(aws_vpc.main.cidr_block, 8, count.index)
  availability_zone = local.azs[count.index]
  tags              = { Name = "${local.name}-public-${count.index}", Tier = "public" }
}

resource "aws_subnet" "app" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(aws_vpc.main.cidr_block, 8, 10 + count.index)
  availability_zone = local.azs[count.index]
  tags              = { Name = "${local.name}-app-${count.index}", Tier = "app" }
}

resource "aws_subnet" "data" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(aws_vpc.main.cidr_block, 8, 20 + count.index)
  availability_zone = local.azs[count.index]
  tags              = { Name = "${local.name}-data-${count.index}", Tier = "data" }
}

resource "aws_eip" "nat" {
  count  = 2
  domain = "vpc"
}

resource "aws_nat_gateway" "main" {
  count         = 2
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id
  tags          = { Name = "${local.name}-nat-${count.index}" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}

resource "aws_route_table" "app" {
  count  = 2
  vpc_id = aws_vpc.main.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.main[count.index].id
  }
}

# data 層はインターネットに出さない（ルートは VPC 内だけ）
resource "aws_route_table" "data" {
  vpc_id = aws_vpc.main.id
}

resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table_association" "app" {
  count          = 2
  subnet_id      = aws_subnet.app[count.index].id
  route_table_id = aws_route_table.app[count.index].id
}

resource "aws_route_table_association" "data" {
  count          = 2
  subnet_id      = aws_subnet.data[count.index].id
  route_table_id = aws_route_table.data.id
}

# ---------- VPC エンドポイント ----------

resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.${local.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = aws_route_table.app[*].id
}

resource "aws_vpc_endpoint" "dynamodb" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.${local.region}.dynamodb"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = aws_route_table.app[*].id
}

resource "aws_vpc_endpoint" "interface" {
  for_each            = toset(["ecr.api", "ecr.dkr", "secretsmanager", "sqs"])
  vpc_id              = aws_vpc.main.id
  service_name        = "com.amazonaws.${local.region}.${each.key}"
  vpc_endpoint_type   = "Interface"
  subnet_ids          = aws_subnet.app[*].id
  security_group_ids  = [aws_security_group.endpoints.id]
  private_dns_enabled = true
}

# ---------- SG（ルールは独立したリソースで書く） ----------

resource "aws_security_group" "alb" {
  name   = "${local.name}-alb"
  vpc_id = aws_vpc.main.id
}

resource "aws_security_group" "web" {
  name   = "${local.name}-web"
  vpc_id = aws_vpc.main.id
}

resource "aws_security_group" "admin" {
  name   = "${local.name}-admin"
  vpc_id = aws_vpc.main.id
}

resource "aws_security_group" "catalog" {
  name   = "${local.name}-catalog"
  vpc_id = aws_vpc.main.id
}

resource "aws_security_group" "batch" {
  name   = "${local.name}-batch"
  vpc_id = aws_vpc.main.id
}

resource "aws_security_group" "lambda" {
  name   = "${local.name}-lambda"
  vpc_id = aws_vpc.main.id
}

resource "aws_security_group" "proxy" {
  name   = "${local.name}-rds-proxy"
  vpc_id = aws_vpc.main.id
}

resource "aws_security_group" "aurora" {
  name   = "${local.name}-aurora"
  vpc_id = aws_vpc.main.id
}

resource "aws_security_group" "redis" {
  name   = "${local.name}-redis"
  vpc_id = aws_vpc.main.id
}

resource "aws_security_group" "search" {
  name   = "${local.name}-opensearch"
  vpc_id = aws_vpc.main.id
}

resource "aws_security_group" "endpoints" {
  name   = "${local.name}-endpoints"
  vpc_id = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "alb_https" {
  security_group_id = aws_security_group.alb.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

locals {
  # 「受ける SG ← 送る SG : ポート」の一覧
  sg_rules = {
    web_from_alb          = { to = aws_security_group.web.id, from = aws_security_group.alb.id, port = 3000 }
    admin_from_alb        = { to = aws_security_group.admin.id, from = aws_security_group.alb.id, port = 3000 }
    catalog_from_alb      = { to = aws_security_group.catalog.id, from = aws_security_group.alb.id, port = 8080 }
    catalog_from_web      = { to = aws_security_group.catalog.id, from = aws_security_group.web.id, port = 8080 }
    proxy_from_lambda     = { to = aws_security_group.proxy.id, from = aws_security_group.lambda.id, port = 5432 }
    proxy_from_catalog    = { to = aws_security_group.proxy.id, from = aws_security_group.catalog.id, port = 5432 }
    proxy_from_admin      = { to = aws_security_group.proxy.id, from = aws_security_group.admin.id, port = 5432 }
    proxy_from_batch      = { to = aws_security_group.proxy.id, from = aws_security_group.batch.id, port = 5432 }
    aurora_from_proxy     = { to = aws_security_group.aurora.id, from = aws_security_group.proxy.id, port = 5432 }
    redis_from_web        = { to = aws_security_group.redis.id, from = aws_security_group.web.id, port = 6379 }
    redis_from_lambda     = { to = aws_security_group.redis.id, from = aws_security_group.lambda.id, port = 6379 }
    search_from_lambda    = { to = aws_security_group.search.id, from = aws_security_group.lambda.id, port = 443 }
    search_from_catalog   = { to = aws_security_group.search.id, from = aws_security_group.catalog.id, port = 443 }
    endpoints_from_web    = { to = aws_security_group.endpoints.id, from = aws_security_group.web.id, port = 443 }
    endpoints_from_lambda = { to = aws_security_group.endpoints.id, from = aws_security_group.lambda.id, port = 443 }
  }
}

resource "aws_vpc_security_group_ingress_rule" "internal" {
  for_each                     = local.sg_rules
  security_group_id            = each.value.to
  referenced_security_group_id = each.value.from
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
}

resource "aws_vpc_security_group_egress_rule" "all" {
  for_each = {
    alb     = aws_security_group.alb.id
    web     = aws_security_group.web.id
    admin   = aws_security_group.admin.id
    catalog = aws_security_group.catalog.id
    batch   = aws_security_group.batch.id
    lambda  = aws_security_group.lambda.id
    proxy   = aws_security_group.proxy.id
  }
  security_group_id = each.value
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}
