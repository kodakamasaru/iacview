# template.yaml と同じ構成の Terraform。テストで事実を突き合わせる
terraform {
  required_providers { aws = { source = "hashicorp/aws", version = "~> 5.0" } }
}
provider "aws" {
  region                      = "ap-northeast-1"
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  skip_region_validation      = true
}
resource "aws_vpc" "main" {
  cidr_block           = "10.1.0.0/16"
  enable_dns_hostnames = true
  tags                 = { Name = "svc-vpc" }
}
resource "aws_internet_gateway" "igw" { vpc_id = aws_vpc.main.id }
resource "aws_subnet" "pub" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.1.1.0/24"
  availability_zone = "ap-northeast-1a"
  tags              = { Name = "svc-pub" }
}
resource "aws_subnet" "app" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.1.2.0/24"
  availability_zone = "ap-northeast-1a"
  tags              = { Name = "svc-app" }
}
resource "aws_eip" "nat" { domain = "vpc" }
resource "aws_nat_gateway" "nat" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.pub.id
  tags          = { Name = "svc-nat" }
}
resource "aws_route_table" "pubrt" { vpc_id = aws_vpc.main.id }
resource "aws_route_table" "apprt" { vpc_id = aws_vpc.main.id }
resource "aws_route" "pubdefault" {
  route_table_id         = aws_route_table.pubrt.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.igw.id
}
resource "aws_route" "appdefault" {
  route_table_id         = aws_route_table.apprt.id
  destination_cidr_block = "0.0.0.0/0"
  nat_gateway_id         = aws_nat_gateway.nat.id
}
resource "aws_route_table_association" "pubassoc" {
  subnet_id      = aws_subnet.pub.id
  route_table_id = aws_route_table.pubrt.id
}
resource "aws_route_table_association" "appassoc" {
  subnet_id      = aws_subnet.app.id
  route_table_id = aws_route_table.apprt.id
}
resource "aws_security_group" "alb" {
  name   = "svc-alb"
  vpc_id = aws_vpc.main.id
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port        = 0
    to_port          = 0
    protocol         = "-1"
    cidr_blocks      = ["0.0.0.0/0"]
    ipv6_cidr_blocks = ["::/0"]
  }
}
resource "aws_security_group" "app" {
  name   = "svc-app"
  vpc_id = aws_vpc.main.id
  ingress {
    from_port       = 8080
    to_port         = 8080
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  egress {
    from_port        = 0
    to_port          = 0
    protocol         = "-1"
    cidr_blocks      = ["0.0.0.0/0"]
    ipv6_cidr_blocks = ["::/0"]
  }
}
resource "aws_security_group" "data" {
  name   = "svc-data"
  vpc_id = aws_vpc.main.id
  egress {
    from_port        = 0
    to_port          = 0
    protocol         = "-1"
    cidr_blocks      = ["0.0.0.0/0"]
    ipv6_cidr_blocks = ["::/0"]
  }
}
resource "aws_vpc_security_group_ingress_rule" "datafromapp" {
  security_group_id            = aws_security_group.data.id
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}
resource "aws_lb" "web" {
  name               = "svc-alb"
  load_balancer_type = "application"
  subnets            = [aws_subnet.pub.id]
  security_groups    = [aws_security_group.alb.id]
}
resource "aws_lb_target_group" "tg" {
  name        = "svc-tg"
  port        = 8080
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id
}
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.web.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.tg.arn
  }
}
resource "aws_ecs_cluster" "main" { name = "svc" }
resource "aws_iam_role" "task" {
  name               = "svc-task"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy" "taskqueue" {
  role   = aws_iam_role.task.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ["sqs:SendMessage"], Resource = aws_sqs_queue.jobs.arn }] })
}
resource "aws_iam_role_policy_attachment" "taskmanaged" {
  role       = aws_iam_role.task.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess"
}
resource "aws_ecr_repository" "app" { name = "svc-app" }
resource "aws_ecs_task_definition" "app" {
  family                   = "svc-app"
  cpu                      = "256"
  memory                   = "512"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  task_role_arn            = aws_iam_role.task.arn
  execution_role_arn       = aws_iam_role.task.arn
  container_definitions = jsonencode([{
    name         = "app"
    image        = "${aws_ecr_repository.app.repository_url}:latest"
    environment  = [{ name = "QUEUE", value = aws_sqs_queue.jobs.url }]
    portMappings = [{ containerPort = 8080 }]
  }])
}
resource "aws_ecs_service" "app" {
  name            = "svc-app"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.app.arn
  desired_count   = 2
  launch_type     = "FARGATE"
  network_configuration {
    subnets          = [aws_subnet.app.id]
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = false
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.tg.arn
    container_name   = "app"
    container_port   = 8080
  }
}
resource "aws_sqs_queue" "dlq" { name = "svc-dlq" }
resource "aws_sqs_queue" "jobs" {
  name                       = "svc-jobs"
  visibility_timeout_seconds = 60
  redrive_policy             = jsonencode({ deadLetterTargetArn = aws_sqs_queue.dlq.arn, maxReceiveCount = 3 })
}
resource "aws_sns_topic" "alerts" { name = "svc-alerts" }
resource "aws_sns_topic_subscription" "alertsqueue" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "sqs"
  endpoint  = aws_sqs_queue.jobs.arn
}
resource "aws_sqs_queue_policy" "jobspolicy" {
  queue_url = aws_sqs_queue.jobs.url
  policy    = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "sns.amazonaws.com" }, Action = "sqs:SendMessage", Resource = aws_sqs_queue.jobs.arn, Condition = { ArnEquals = { "aws:SourceArn" = aws_sns_topic.alerts.arn } } }] })
}
resource "aws_iam_role" "fn" {
  name               = "svc-fn"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_policy" "tableaccess" {
  name   = "svc-table"
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ["dynamodb:GetItem"], Resource = aws_dynamodb_table.orders.arn }] })
}
resource "aws_iam_role_policy_attachment" "fntable" {
  role       = aws_iam_role.fn.name
  policy_arn = aws_iam_policy.tableaccess.arn
}
resource "aws_dynamodb_table" "orders" {
  name         = "svc-orders"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  attribute {
    name = "pk"
    type = "S"
  }
}
resource "aws_lambda_function" "worker" {
  function_name = "svc-worker"
  role          = aws_iam_role.fn.arn
  handler       = "i.h"
  runtime       = "python3.12"
  s3_bucket     = "code"
  s3_key        = "worker.zip"
  environment {
    variables = { TABLE = aws_dynamodb_table.orders.name }
  }
  vpc_config {
    subnet_ids         = [aws_subnet.app.id]
    security_group_ids = [aws_security_group.app.id]
  }
}
resource "aws_lambda_event_source_mapping" "jobs" {
  event_source_arn = aws_sqs_queue.jobs.arn
  function_name    = aws_lambda_function.worker.arn
  batch_size       = 5
}
resource "aws_lambda_function_url" "workerurl" {
  function_name      = aws_lambda_function.worker.function_name
  authorization_type = "NONE"
}
resource "aws_s3_bucket" "uploads" { bucket = "svc-uploads" }
resource "aws_s3_bucket_public_access_block" "uploadspab" {
  bucket                  = aws_s3_bucket.uploads.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_versioning" "uploadsver" {
  bucket = aws_s3_bucket.uploads.id
  versioning_configuration { status = "Enabled" }
}
resource "aws_s3_bucket_notification" "uploadsevents" {
  bucket = aws_s3_bucket.uploads.id
  lambda_function {
    lambda_function_arn = aws_lambda_function.worker.arn
    events              = ["s3:ObjectCreated:*"]
  }
}
resource "aws_lambda_permission" "fromuploads" {
  function_name = aws_lambda_function.worker.function_name
  action        = "lambda:InvokeFunction"
  principal     = "s3.amazonaws.com"
  source_arn    = aws_s3_bucket.uploads.arn
}
resource "aws_cloudwatch_event_rule" "nightly" {
  name                = "svc-nightly"
  schedule_expression = "rate(1 day)"
}
resource "aws_cloudwatch_event_target" "nightlyworker" {
  rule      = aws_cloudwatch_event_rule.nightly.name
  target_id = "worker"
  arn       = aws_lambda_function.worker.arn
}
resource "aws_apigatewayv2_api" "http" {
  name          = "svc-http"
  protocol_type = "HTTP"
}
resource "aws_apigatewayv2_integration" "workerinteg" {
  api_id           = aws_apigatewayv2_api.http.id
  integration_type = "AWS_PROXY"
  integration_uri  = aws_lambda_function.worker.invoke_arn
}
resource "aws_apigatewayv2_route" "getworker" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "GET /work"
  target    = "integrations/${aws_apigatewayv2_integration.workerinteg.id}"
}
resource "aws_api_gateway_rest_api" "rest" { name = "svc-rest" }
resource "aws_api_gateway_resource" "items" {
  rest_api_id = aws_api_gateway_rest_api.rest.id
  parent_id   = aws_api_gateway_rest_api.rest.root_resource_id
  path_part   = "items"
}
resource "aws_api_gateway_method" "get" {
  rest_api_id   = aws_api_gateway_rest_api.rest.id
  resource_id   = aws_api_gateway_resource.items.id
  http_method   = "GET"
  authorization = "NONE"
}
resource "aws_api_gateway_integration" "get" {
  rest_api_id             = aws_api_gateway_rest_api.rest.id
  resource_id             = aws_api_gateway_resource.items.id
  http_method             = "GET"
  type                    = "AWS_PROXY"
  integration_http_method = "POST"
  uri                     = aws_lambda_function.worker.invoke_arn
}
resource "aws_iam_role" "flow" {
  name               = "svc-flow"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "states.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_sfn_state_machine" "flow" {
  name     = "svc-flow"
  role_arn = aws_iam_role.flow.arn
  definition = jsonencode({
    StartAt = "Work"
    States  = { Work = { Type = "Task", Resource = aws_lambda_function.worker.arn, End = true } }
  })
}
resource "aws_db_subnet_group" "db" {
  name       = "svc-db"
  subnet_ids = [aws_subnet.app.id]
}
resource "aws_rds_cluster" "aurora" {
  cluster_identifier     = "svc-aurora"
  engine                 = "aurora-postgresql"
  master_username        = "app"
  master_password        = "dummy-password"
  db_subnet_group_name   = aws_db_subnet_group.db.name
  vpc_security_group_ids = [aws_security_group.data.id]
  skip_final_snapshot    = true
}
resource "aws_rds_cluster_instance" "aurora1" {
  identifier         = "svc-aurora-1"
  cluster_identifier = aws_rds_cluster.aurora.id
  engine             = "aurora-postgresql"
  instance_class     = "db.t4g.medium"
}
resource "aws_elasticache_subnet_group" "cache" {
  name       = "svc-cache"
  subnet_ids = [aws_subnet.app.id]
}
resource "aws_elasticache_replication_group" "cache" {
  replication_group_id = "svc-cache"
  description          = "cache"
  node_type            = "cache.t4g.micro"
  subnet_group_name    = aws_elasticache_subnet_group.cache.name
  security_group_ids   = [aws_security_group.data.id]
}
resource "aws_efs_file_system" "shared" { tags = { Name = "svc-efs" } }
resource "aws_efs_mount_target" "sharedapp" {
  file_system_id  = aws_efs_file_system.shared.id
  subnet_id       = aws_subnet.app.id
  security_groups = [aws_security_group.data.id]
}
resource "aws_secretsmanager_secret" "api" { name = "svc-api" }
resource "aws_cloudfront_distribution" "cdn" {
  enabled = true
  origin {
    domain_name = aws_s3_bucket.uploads.bucket_regional_domain_name
    origin_id   = "s3"
  }
  default_cache_behavior {
    target_origin_id       = "s3"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = "658327ea-f89d-4fab-a63d-7e88639e58f6"
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate { cloudfront_default_certificate = true }
}
resource "aws_route53_zone" "public" { name = "example.test" }
resource "aws_route53_record" "www" {
  zone_id = aws_route53_zone.public.zone_id
  name    = "www.example.test"
  type    = "A"
  alias {
    name                   = aws_lb.web.dns_name
    zone_id                = aws_lb.web.zone_id
    evaluate_target_health = false
  }
}
resource "aws_wafv2_web_acl" "edge" {
  name  = "svc-waf"
  scope = "REGIONAL"
  default_action {
    allow {}
  }
  visibility_config {
    cloudwatch_metrics_enabled = false
    metric_name                = "waf"
    sampled_requests_enabled   = false
  }
}
resource "aws_cognito_user_pool" "users" { name = "svc-users" }
resource "aws_kms_key" "data" { description = "svc" }
