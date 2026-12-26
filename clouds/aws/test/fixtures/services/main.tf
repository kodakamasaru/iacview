# AWS の種類の表（model/extract/aws/services.mjs）を確かめる構成。
# 置き場所・配線・公開経路を、既定の読み方で読めない形を中心に 1 つずつ書く。実行はしない（plan だけ）。
terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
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

# ---------- ネットワーク ----------

resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16"
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
}

resource "aws_egress_only_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
}

resource "aws_subnet" "public" {
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.0.0.0/24"
}

resource "aws_subnet" "data_a" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = "ap-northeast-1a"
}

resource "aws_subnet" "data_c" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.2.0/24"
  availability_zone = "ap-northeast-1c"
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

resource "aws_security_group" "web" {
  vpc_id = aws_vpc.main.id
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "data" {
  vpc_id = aws_vpc.main.id
}

# ---------- 入口 ----------

resource "aws_instance" "app" {
  ami           = "ami-00000000000000000"
  instance_type = "t3.micro"
  subnet_id     = aws_subnet.data_a.id
}

resource "aws_elb" "public" {
  name            = "catalog-clb"
  subnets         = [aws_subnet.public.id]
  security_groups = [aws_security_group.web.id]
  instances       = [aws_instance.app.id]
  listener {
    instance_port     = 80
    instance_protocol = "http"
    lb_port           = 80
    lb_protocol       = "http"
  }
}

resource "aws_elb" "internal" {
  name     = "catalog-clb-internal"
  internal = true
  subnets  = [aws_subnet.data_a.id]
  listener {
    instance_port     = 80
    instance_protocol = "http"
    lb_port           = 80
    lb_protocol       = "http"
  }
}

resource "aws_lb" "gateway" {
  name               = "catalog-gwlb"
  load_balancer_type = "gateway"
  subnets            = [aws_subnet.data_a.id]
}

resource "aws_lb" "app" {
  name    = "catalog-alb"
  subnets = [aws_subnet.public.id, aws_subnet.data_a.id]
}

resource "aws_lb_target_group" "app" {
  name     = "catalog-tg"
  port     = 80
  protocol = "HTTP"
  vpc_id   = aws_vpc.main.id
}

resource "aws_lb_listener" "app" {
  load_balancer_arn = aws_lb.app.arn
  port              = 80
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.app.arn
  }
}

resource "aws_launch_template" "app" {
  image_id = "ami-00000000000000000"
}

resource "aws_autoscaling_group" "app" {
  min_size            = 1
  max_size            = 2
  vpc_zone_identifier = [aws_subnet.data_a.id, aws_subnet.data_c.id]
  target_group_arns   = [aws_lb_target_group.app.arn]
  launch_template {
    id = aws_launch_template.app.id
  }
}

resource "aws_transfer_server" "public" {}

resource "aws_transfer_server" "private" {
  endpoint_type = "VPC"
  endpoint_details {
    vpc_id             = aws_vpc.main.id
    subnet_ids         = [aws_subnet.data_a.id]
    security_group_ids = [aws_security_group.data.id]
  }
}

resource "aws_apprunner_service" "public" {
  service_name = "catalog-public"
  source_configuration {
    image_repository {
      image_identifier      = "public.ecr.aws/nginx/nginx:latest"
      image_repository_type = "ECR_PUBLIC"
    }
  }
  instance_configuration {
    instance_role_arn = aws_iam_role.app.arn
  }
}

resource "aws_apprunner_service" "private" {
  service_name = "catalog-private"
  source_configuration {
    image_repository {
      image_identifier      = "public.ecr.aws/nginx/nginx:latest"
      image_repository_type = "ECR_PUBLIC"
    }
  }
  network_configuration {
    ingress_configuration {
      is_publicly_accessible = false
    }
  }
}

resource "aws_iam_role" "app" {
  name = "catalog-app"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "tasks.apprunner.amazonaws.com" } }]
  })
}

# ---------- サブネットグループ経由のデータベース ----------

resource "aws_docdb_subnet_group" "main" {
  name       = "catalog-docdb"
  subnet_ids = [aws_subnet.data_a.id, aws_subnet.data_c.id]
}

resource "aws_docdb_cluster" "main" {
  cluster_identifier     = "catalog-docdb"
  master_username        = "admin"
  master_password        = "dummy-password"
  db_subnet_group_name   = aws_docdb_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.data.id]
}

resource "aws_neptune_subnet_group" "main" {
  name       = "catalog-neptune"
  subnet_ids = [aws_subnet.data_a.id, aws_subnet.data_c.id]
}

resource "aws_neptune_cluster" "main" {
  cluster_identifier        = "catalog-neptune"
  neptune_subnet_group_name = aws_neptune_subnet_group.main.name
  vpc_security_group_ids    = [aws_security_group.data.id]
}

resource "aws_memorydb_subnet_group" "main" {
  name       = "catalog-memorydb"
  subnet_ids = [aws_subnet.data_a.id, aws_subnet.data_c.id]
}

resource "aws_memorydb_cluster" "main" {
  name               = "catalog-memorydb"
  acl_name           = "open-access"
  node_type          = "db.t4g.small"
  subnet_group_name  = aws_memorydb_subnet_group.main.name
  security_group_ids = [aws_security_group.data.id]
}

resource "aws_dax_subnet_group" "main" {
  name       = "catalog-dax"
  subnet_ids = [aws_subnet.data_a.id, aws_subnet.data_c.id]
}

resource "aws_dax_cluster" "main" {
  cluster_name       = "catalog-dax"
  iam_role_arn       = aws_iam_role.app.arn
  node_type          = "dax.t3.small"
  replication_factor = 1
  subnet_group_name  = aws_dax_subnet_group.main.name
  security_group_ids = [aws_security_group.data.id]
}

resource "aws_dms_replication_subnet_group" "main" {
  replication_subnet_group_id          = "catalog-dms"
  replication_subnet_group_description = "catalog"
  subnet_ids                           = [aws_subnet.data_a.id, aws_subnet.data_c.id]
}

resource "aws_dms_replication_instance" "main" {
  replication_instance_id     = "catalog-dms"
  replication_instance_class  = "dms.t3.micro"
  replication_subnet_group_id = aws_dms_replication_subnet_group.main.id
  vpc_security_group_ids      = [aws_security_group.data.id]
  publicly_accessible         = false
}

resource "aws_dms_endpoint" "source" {
  endpoint_id   = "catalog-source"
  endpoint_type = "source"
  engine_name   = "docdb"
  server_name   = aws_docdb_cluster.main.endpoint
  port          = 27017
  database_name = "app"
  username      = "admin"
  password      = "dummy-password"
}

resource "aws_dms_endpoint" "target" {
  endpoint_id   = "catalog-target"
  endpoint_type = "target"
  engine_name   = "neptune"
  server_name   = aws_neptune_cluster.main.endpoint
  port          = 8182
}

resource "aws_dms_replication_task" "main" {
  replication_task_id      = "catalog-task"
  migration_type           = "full-load"
  replication_instance_arn = aws_dms_replication_instance.main.replication_instance_arn
  source_endpoint_arn      = aws_dms_endpoint.source.endpoint_arn
  target_endpoint_arn      = aws_dms_endpoint.target.endpoint_arn
  table_mappings           = jsonencode({ rules = [] })
}

resource "aws_mq_broker" "public" {
  broker_name         = "catalog-mq"
  engine_type         = "ActiveMQ"
  engine_version      = "5.18"
  host_instance_type  = "mq.t3.micro"
  publicly_accessible = true
  user {
    username = "admin"
    password = "dummy-password-1"
  }
}

# ---------- 別のリソースに書かれた配線 ----------

resource "aws_lambda_function" "resolver" {
  function_name = "catalog-resolver"
  role          = aws_iam_role.app.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = "function.zip"
}

resource "aws_appsync_graphql_api" "public" {
  name                = "catalog-public"
  authentication_type = "API_KEY"
}

resource "aws_appsync_graphql_api" "private" {
  name                = "catalog-private"
  authentication_type = "API_KEY"
  visibility          = "PRIVATE"
}

resource "aws_appsync_datasource" "fn" {
  api_id           = aws_appsync_graphql_api.public.id
  name             = "fn"
  type             = "AWS_LAMBDA"
  service_role_arn = aws_iam_role.app.arn
  lambda_config {
    function_arn = aws_lambda_function.resolver.arn
  }
}

resource "aws_iot_topic_rule" "main" {
  name        = "catalog_rule"
  enabled     = true
  sql         = "SELECT * FROM 'catalog'"
  sql_version = "2016-03-23"
  lambda {
    function_arn = aws_lambda_function.resolver.arn
  }
}

resource "aws_eks_cluster" "main" {
  name     = "catalog"
  role_arn = aws_iam_role.app.arn
  vpc_config {
    subnet_ids = [aws_subnet.data_a.id, aws_subnet.data_c.id]
  }
}

resource "aws_eks_fargate_profile" "main" {
  cluster_name           = aws_eks_cluster.main.name
  fargate_profile_name   = "catalog"
  pod_execution_role_arn = aws_iam_role.app.arn
  subnet_ids             = [aws_subnet.data_a.id]
  selector {
    namespace = "default"
  }
}

resource "aws_s3_bucket" "from" {
  bucket = "catalog-from"
}

resource "aws_s3_bucket" "to" {
  bucket = "catalog-to"
}

resource "aws_datasync_location_s3" "from" {
  s3_bucket_arn = aws_s3_bucket.from.arn
  subdirectory  = "/"
  s3_config {
    bucket_access_role_arn = aws_iam_role.app.arn
  }
}

resource "aws_datasync_location_s3" "to" {
  s3_bucket_arn = aws_s3_bucket.to.arn
  subdirectory  = "/"
  s3_config {
    bucket_access_role_arn = aws_iam_role.app.arn
  }
}

resource "aws_datasync_task" "main" {
  source_location_arn      = aws_datasync_location_s3.from.arn
  destination_location_arn = aws_datasync_location_s3.to.arn
}

resource "aws_ebs_volume" "main" {
  availability_zone = "ap-northeast-1a"
  size              = 8
}

resource "aws_volume_attachment" "main" {
  device_name = "/dev/sdf"
  instance_id = aws_instance.app.id
  volume_id   = aws_ebs_volume.main.id
}

# ---------- 運用 ----------

resource "aws_cloudwatch_log_group" "app" {
  name = "/aws/lambda/catalog-resolver"
}

resource "aws_sns_topic" "alarm" {
  name = "catalog-alarm"
}

resource "aws_cloudwatch_metric_alarm" "errors" {
  alarm_name          = "catalog-errors"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  metric_name         = "Errors"
  namespace           = "AWS/Lambda"
  period              = 60
  statistic           = "Sum"
  threshold           = 0
  alarm_actions       = [aws_sns_topic.alarm.arn]
  dimensions          = { FunctionName = aws_lambda_function.resolver.function_name }
}

resource "aws_backup_vault" "main" {
  name = "catalog"
}

resource "aws_backup_plan" "main" {
  name = "catalog"
  rule {
    rule_name         = "daily"
    target_vault_name = aws_backup_vault.main.name
    schedule          = "cron(0 0 * * ? *)"
  }
}

resource "aws_backup_selection" "main" {
  name         = "catalog"
  plan_id      = aws_backup_plan.main.id
  iam_role_arn = aws_iam_role.app.arn
  resources    = [aws_s3_bucket.from.arn]
}

resource "aws_flow_log" "main" {
  vpc_id          = aws_vpc.main.id
  traffic_type    = "ALL"
  log_destination = aws_s3_bucket.to.arn
  log_destination_type = "s3"
}

resource "aws_ssm_parameter" "sg" {
  name  = "/catalog/sg"
  type  = "String"
  value = aws_security_group.web.id
}

resource "aws_synthetics_canary" "main" {
  name                 = "catalog"
  artifact_s3_location = "s3://${aws_s3_bucket.to.bucket}/"
  execution_role_arn   = aws_iam_role.app.arn
  handler              = "index.handler"
  runtime_version      = "syn-nodejs-puppeteer-9.1"
  zip_file             = "function.zip"
  schedule {
    expression = "rate(5 minutes)"
  }
  vpc_config {
    subnet_ids         = [aws_subnet.public.id]
    security_group_ids = [aws_security_group.web.id]
  }
}
