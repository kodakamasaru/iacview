# 図の検証用の合成サンプル: マイクロサービス（ECS Service Connect のサービス群 + EKS）
# API Gateway → VPC Link → 内部 ALB、サービス間通信、1 つのものが複数サブネットに属する EKS を確かめる。
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region                      = "ap-northeast-1"
  access_key                  = "mock"
  secret_key                  = "mock"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}

locals {
  name = "mesh"
  azs  = ["ap-northeast-1a", "ap-northeast-1c", "ap-northeast-1d"]
  # サービス名 → 呼び出す先のサービス
  services = {
    gateway  = ["users", "catalog", "orders"]
    users    = []
    catalog  = ["search"]
    orders   = ["payments", "users", "catalog"]
    payments = []
    search   = []
  }
  tables = ["users", "catalog", "orders", "payments"]
  ecs_assume = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

module "vpc" {
  source = "../_shared/vpc"
  name   = local.name
  cidr   = "10.30.0.0/16"
  public = true
}

module "vpc_public" {
  source     = "../_shared/tier"
  name       = local.name
  tier       = "public"
  vpc_id     = module.vpc.vpc_id
  cidr       = module.vpc.cidr
  netnum     = 0
  azs        = local.azs
  public     = true
  igw_id     = module.vpc.igw_id
  create_nat = true
}

module "vpc_ingress" {
  source  = "../_shared/tier"
  name    = local.name
  tier    = "ingress"
  vpc_id  = module.vpc.vpc_id
  cidr    = module.vpc.cidr
  netnum  = 10
  azs     = local.azs
  nat_ids = module.vpc_public.nat_ids
}

module "vpc_ecs" {
  source  = "../_shared/tier"
  name    = local.name
  tier    = "ecs"
  vpc_id  = module.vpc.vpc_id
  cidr    = module.vpc.cidr
  netnum  = 20
  azs     = local.azs
  nat_ids = module.vpc_public.nat_ids
}

module "vpc_eks" {
  source  = "../_shared/tier"
  name    = local.name
  tier    = "eks"
  vpc_id  = module.vpc.vpc_id
  cidr    = module.vpc.cidr
  netnum  = 30
  azs     = local.azs
  nat_ids = module.vpc_public.nat_ids
}

module "vpc_data" {
  source = "../_shared/tier"
  name   = local.name
  tier   = "data"
  vpc_id = module.vpc.vpc_id
  cidr   = module.vpc.cidr
  netnum = 40
  azs    = local.azs
}

# ---------- 入口: API Gateway → VPC Link → 内部 ALB → gateway サービス ----------

resource "aws_security_group" "link" {
  name   = "${local.name}-link"
  vpc_id = module.vpc.vpc_id
  egress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["10.30.0.0/16"]
  }
}

resource "aws_security_group" "alb" {
  name   = "${local.name}-alb"
  vpc_id = module.vpc.vpc_id
  ingress {
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    security_groups = [aws_security_group.link.id]
  }
  egress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["10.30.0.0/16"]
  }
}

resource "aws_lb" "internal" {
  name            = "${local.name}-internal"
  internal        = true
  subnets         = module.vpc_ingress.ids
  security_groups = [aws_security_group.alb.id]
}

resource "aws_lb_target_group" "gateway" {
  name        = "${local.name}-gateway"
  port        = 80
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = module.vpc.vpc_id
}

resource "aws_lb_listener" "internal" {
  load_balancer_arn = aws_lb.internal.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.gateway.arn
  }
}

resource "aws_apigatewayv2_api" "main" {
  name          = local.name
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_vpc_link" "main" {
  name               = local.name
  security_group_ids = [aws_security_group.link.id]
  subnet_ids         = module.vpc_ingress.ids
}

resource "aws_apigatewayv2_integration" "alb" {
  api_id             = aws_apigatewayv2_api.main.id
  integration_type   = "HTTP_PROXY"
  integration_method = "ANY"
  integration_uri    = aws_lb_listener.internal.arn
  connection_type    = "VPC_LINK"
  connection_id      = aws_apigatewayv2_vpc_link.main.id
}

resource "aws_apigatewayv2_route" "proxy" {
  api_id    = aws_apigatewayv2_api.main.id
  route_key = "ANY /{proxy+}"
  target    = "integrations/${aws_apigatewayv2_integration.alb.id}"
}

# ---------- ECS Service Connect のサービス群 ----------

resource "aws_service_discovery_http_namespace" "main" {
  name = "${local.name}.local"
}

resource "aws_ecs_cluster" "main" {
  name = local.name
  service_connect_defaults {
    namespace = aws_service_discovery_http_namespace.main.arn
  }
}

resource "aws_security_group" "service" {
  for_each = local.services
  name     = "${local.name}-${each.key}"
  vpc_id   = module.vpc.vpc_id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_vpc_security_group_ingress_rule" "alb_gateway" {
  security_group_id            = aws_security_group.service["gateway"].id
  referenced_security_group_id = aws_security_group.alb.id
  from_port                    = 80
  to_port                      = 80
  ip_protocol                  = "tcp"
}

# 呼び出す側の SG からだけ受ける（サービス間の線の根拠）
resource "aws_vpc_security_group_ingress_rule" "mesh" {
  for_each = merge([
    for caller, callees in local.services : { for callee in callees : "${caller}-${callee}" => { caller = caller, callee = callee } }
  ]...)
  security_group_id            = aws_security_group.service[each.value.callee].id
  referenced_security_group_id = aws_security_group.service[each.value.caller].id
  from_port                    = 80
  to_port                      = 80
  ip_protocol                  = "tcp"
}

resource "aws_iam_role" "execution" {
  name               = "${local.name}-execution"
  assume_role_policy = local.ecs_assume
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role" "task" {
  for_each           = local.services
  name               = "${local.name}-${each.key}"
  assume_role_policy = local.ecs_assume
}

resource "aws_dynamodb_table" "service" {
  for_each     = toset(local.tables)
  name         = "${local.name}-${each.key}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"
  attribute {
    name = "id"
    type = "S"
  }
}

resource "aws_iam_role_policy" "table" {
  for_each = toset(local.tables)
  role     = aws_iam_role.task[each.key].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query"], Resource = aws_dynamodb_table.service[each.key].arn }]
  })
}

resource "aws_opensearch_domain" "search" {
  domain_name    = "${local.name}-search"
  engine_version = "OpenSearch_2.11"
  cluster_config {
    instance_type  = "t3.small.search"
    instance_count = 3
  }
  vpc_options {
    subnet_ids         = module.vpc_data.ids
    security_group_ids = [aws_security_group.service["search"].id]
  }
}

resource "aws_iam_role_policy" "search" {
  role = aws_iam_role.task["search"].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["es:ESHttpGet", "es:ESHttpPost"], Resource = "${aws_opensearch_domain.search.arn}/*" }]
  })
}

resource "aws_ecs_task_definition" "service" {
  for_each                 = local.services
  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task[each.key].arn
  container_definitions = jsonencode([{
    name         = each.key
    image        = "public.ecr.aws/nginx/nginx:stable"
    portMappings = [{ name = "http", containerPort = 80 }]
  }])
}

resource "aws_ecs_service" "service" {
  for_each        = local.services
  name            = each.key
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.service[each.key].arn
  desired_count   = 2
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = module.vpc_ecs.ids
    security_groups = [aws_security_group.service[each.key].id]
  }
  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.main.arn
    service {
      port_name = "http"
      client_alias {
        port = 80
      }
    }
  }
  dynamic "load_balancer" {
    for_each = each.key == "gateway" ? [1] : []
    content {
      target_group_arn = aws_lb_target_group.gateway.arn
      container_name   = each.key
      container_port   = 80
    }
  }
}

# ---------- 非同期の連携: orders → SNS → payments / search ----------

resource "aws_sns_topic" "orders" {
  name = "${local.name}-orders"
}

resource "aws_sqs_queue" "subscriber" {
  for_each = toset(["payments", "search"])
  name     = "${local.name}-${each.key}"
}

resource "aws_sns_topic_subscription" "subscriber" {
  for_each  = aws_sqs_queue.subscriber
  topic_arn = aws_sns_topic.orders.arn
  protocol  = "sqs"
  endpoint  = each.value.arn
}

# 購読側のキューの受信権限と、決済サービスの API キー
resource "aws_iam_role_policy" "subscriber" {
  for_each = aws_sqs_queue.subscriber
  role     = aws_iam_role.task[each.key].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["sqs:ReceiveMessage", "sqs:DeleteMessage"], Resource = each.value.arn }]
  })
}

resource "aws_sqs_queue_policy" "subscriber" {
  for_each  = aws_sqs_queue.subscriber
  queue_url = each.value.url
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "sns.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = each.value.arn
      Condition = { ArnEquals = { "aws:SourceArn" = aws_sns_topic.orders.arn } }
    }]
  })
}

resource "aws_secretsmanager_secret" "payment_key" {
  name = "${local.name}/payment-key"
}

resource "aws_iam_role_policy" "payment_key" {
  role = aws_iam_role.task["payments"].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = aws_secretsmanager_secret.payment_key.arn }]
  })
}

resource "aws_iam_role_policy" "orders_publish" {
  role = aws_iam_role.task["orders"].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["sns:Publish"], Resource = aws_sns_topic.orders.arn }]
  })
}

# ---------- EKS: 機械学習の推論だけ別基盤。ノードグループが複数サブネットにまたがる ----------

resource "aws_iam_role" "eks" {
  name = "${local.name}-eks"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "eks.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "eks" {
  role       = aws_iam_role.eks.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKSClusterPolicy"
}

resource "aws_iam_role" "node" {
  name = "${local.name}-node"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "node" {
  for_each   = toset(["AmazonEKSWorkerNodePolicy", "AmazonEKS_CNI_Policy", "AmazonEC2ContainerRegistryReadOnly"])
  role       = aws_iam_role.node.name
  policy_arn = "arn:aws:iam::aws:policy/${each.key}"
}

resource "aws_eks_cluster" "main" {
  name     = local.name
  role_arn = aws_iam_role.eks.arn
  vpc_config {
    subnet_ids = module.vpc_eks.ids
  }
}

resource "aws_eks_node_group" "main" {
  for_each        = { general = "m6i.large", gpu = "g5.xlarge" }
  cluster_name    = aws_eks_cluster.main.name
  node_group_name = each.key
  node_role_arn   = aws_iam_role.node.arn
  subnet_ids      = module.vpc_eks.ids
  instance_types  = [each.value]
  scaling_config {
    desired_size = 2
    max_size     = 6
    min_size     = 2
  }
}
