# コンテナ: ECS（Fargate）のサービス 3 つ（web / admin / catalog）と、夜間に Scheduler から起動するエクスポートのタスク
resource "aws_ecs_cluster" "main" {
  name = "${local.name}-cluster"
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

locals {
  apps = ["web", "admin", "catalog", "export"]
}

resource "aws_ecr_repository" "app" {
  for_each             = toset(local.apps)
  name                 = "${local.name}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_cloudwatch_log_group" "app" {
  for_each          = toset(local.apps)
  name              = "/ecs/${local.name}/${each.key}"
  retention_in_days = 30
}

resource "aws_iam_role" "ecs_execution" {
  name = "${local.name}-ecs-execution"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "ecs_execution" {
  role       = aws_iam_role.ecs_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role" "task" {
  for_each = toset(local.apps)
  name     = "${local.name}-${each.key}-task"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

# タスクごとの権限（相手は具体的な ARN）
resource "aws_iam_role_policy" "web" {
  role = aws_iam_role.task["web"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["kinesis:PutRecord", "kinesis:PutRecords"], Resource = module.analytics.clickstream.arn },
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = "${aws_s3_bucket.this["uploads"].arn}/*" },
    ]
  })
}

resource "aws_iam_role_policy" "admin" {
  role = aws_iam_role.task["admin"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["rds-db:connect"], Resource = local.db_user_arn },
      { Effect = "Allow", Action = ["dynamodb:PutItem", "dynamodb:UpdateItem"], Resource = [aws_dynamodb_table.products.arn, aws_dynamodb_table.inventory.arn] },
      { Effect = "Allow", Action = ["events:PutEvents"], Resource = aws_cloudwatch_event_bus.shop.arn },
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject"], Resource = "${aws_s3_bucket.this["images"].arn}/*" },
    ]
  })
}

resource "aws_iam_role_policy" "catalog" {
  role = aws_iam_role.task["catalog"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["rds-db:connect"], Resource = local.db_user_arn },
      { Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:Query"], Resource = aws_dynamodb_table.products.arn },
      { Effect = "Allow", Action = ["es:ESHttpGet"], Resource = "${aws_opensearch_domain.products.arn}/*" },
    ]
  })
}

resource "aws_iam_role_policy" "export" {
  role = aws_iam_role.task["export"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["rds-db:connect"], Resource = local.db_user_arn },
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = "${aws_s3_bucket.this["lake_raw"].arn}/orders/*" },
    ]
  })
}

locals {
  # コンテナごとの環境変数（接続先）
  app_env = {
    web     = { REDIS_HOST = aws_elasticache_replication_group.sessions.primary_endpoint_address, CLICKSTREAM = module.analytics.clickstream.name, CATALOG_URL = "http://catalog.${local.name}.internal:8080" }
    admin   = { DB_HOST = aws_db_proxy.orders.endpoint, EVENT_BUS = aws_cloudwatch_event_bus.shop.name, IMAGES_BUCKET = aws_s3_bucket.this["images"].bucket }
    catalog = { DB_HOST = aws_db_proxy.orders.endpoint, PRODUCTS_TABLE = aws_dynamodb_table.products.name, SEARCH_ENDPOINT = aws_opensearch_domain.products.endpoint }
    export  = { DB_HOST = aws_db_proxy.orders.endpoint, LAKE_BUCKET = aws_s3_bucket.this["lake_raw"].bucket }
  }
  app_port = { web = 3000, admin = 3000, catalog = 8080, export = 0 }
}

resource "aws_ecs_task_definition" "app" {
  for_each                 = toset(["web", "admin", "catalog"])
  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.ecs_execution.arn
  task_role_arn            = aws_iam_role.task[each.key].arn
  container_definitions = jsonencode([{
    name         = each.key
    image        = "${aws_ecr_repository.app[each.key].repository_url}:latest"
    essential    = true
    portMappings = [{ containerPort = local.app_port[each.key] }]
    environment  = [for k, v in local.app_env[each.key] : { name = k, value = v }]
    logConfiguration = {
      logDriver = "awslogs"
      options   = { "awslogs-group" = aws_cloudwatch_log_group.app[each.key].name, "awslogs-region" = local.region, "awslogs-stream-prefix" = each.key }
    }
  }])
}

resource "aws_ecs_task_definition" "export" {
  family                   = "${local.name}-export"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.ecs_execution.arn
  task_role_arn            = aws_iam_role.task["export"].arn
  container_definitions = jsonencode([{
    name        = "export"
    image       = "${aws_ecr_repository.app["export"].repository_url}:latest"
    essential   = true
    environment = [for k, v in local.app_env["export"] : { name = k, value = v }]
    logConfiguration = {
      logDriver = "awslogs"
      options   = { "awslogs-group" = aws_cloudwatch_log_group.app["export"].name, "awslogs-region" = local.region, "awslogs-stream-prefix" = "export" }
    }
  }])
}

resource "aws_ecs_service" "web" {
  name            = "${local.name}-web"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.app["web"].arn
  desired_count   = 2
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = aws_subnet.app[*].id
    security_groups = [aws_security_group.web.id]
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.app["web"].arn
    container_name   = "web"
    container_port   = 3000
  }
}

resource "aws_ecs_service" "admin" {
  name            = "${local.name}-admin"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.app["admin"].arn
  desired_count   = 1
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = aws_subnet.app[*].id
    security_groups = [aws_security_group.admin.id]
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.app["admin"].arn
    container_name   = "admin"
    container_port   = 3000
  }
}

resource "aws_ecs_service" "catalog" {
  name            = "${local.name}-catalog"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.app["catalog"].arn
  desired_count   = 2
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = aws_subnet.app[*].id
    security_groups = [aws_security_group.catalog.id]
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.app["catalog"].arn
    container_name   = "catalog"
    container_port   = 8080
  }
}

resource "aws_scheduler_schedule" "nightly_export" {
  name                = "${local.name}-nightly-export"
  schedule_expression = "cron(0 18 * * ? *)"
  flexible_time_window {
    mode = "OFF"
  }
  target {
    arn      = aws_ecs_cluster.main.arn
    role_arn = aws_iam_role.scheduler.arn
    ecs_parameters {
      task_definition_arn = aws_ecs_task_definition.export.arn_without_revision
      launch_type         = "FARGATE"
      network_configuration {
        subnets         = aws_subnet.app[*].id
        security_groups = [aws_security_group.batch.id]
      }
    }
  }
}

# ---------- CI/CD ----------

module "cicd" {
  source                = "./modules/cicd"
  name                  = local.name
  apps                  = local.apps
  repositories          = aws_ecr_repository.app
  artifacts             = aws_s3_bucket.this["artifacts"]
  source_connection_arn = "arn:aws:codestar-connections:${local.region}:${local.account_id}:connection/shop-github"
  cluster_name          = aws_ecs_cluster.main.name
  service_names         = { web = aws_ecs_service.web.name, admin = aws_ecs_service.admin.name, catalog = aws_ecs_service.catalog.name }
  deployed_role_arns    = concat([aws_iam_role.ecs_execution.arn], [for r in aws_iam_role.task : r.arn])
}
