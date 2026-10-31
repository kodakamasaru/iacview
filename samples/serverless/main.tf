# 図の検証用の合成サンプル: VPC を使わないサーバーレスの注文処理（イベント駆動が重い構成）
# VPC の枠が無いときの配置、Step Functions が多数の Lambda を呼ぶ線、DLQ の連鎖を確かめる。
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
  name  = "orders"
  steps = ["validate", "reserve", "charge", "ship", "notify", "compensate"]
  # キューの名前 → 処理する Lambda
  queues = {
    fulfilment = "ship"
    email      = "notify"
  }
}

resource "aws_cognito_user_pool" "main" {
  name = local.name
}

resource "aws_cognito_user_pool_client" "main" {
  name         = "${local.name}-web"
  user_pool_id = aws_cognito_user_pool.main.id
}

resource "aws_dynamodb_table" "orders" {
  name             = "${local.name}-orders"
  billing_mode     = "PAY_PER_REQUEST"
  hash_key         = "id"
  stream_enabled   = true
  stream_view_type = "NEW_IMAGE"
  attribute {
    name = "id"
    type = "S"
  }
}

resource "aws_s3_bucket" "receipts" {
  bucket = "${local.name}-receipts"
}

# ---------- Lambda と権限 ----------

resource "aws_iam_role" "fn" {
  for_each = toset(concat(local.steps, ["api", "stream"]))
  name     = "${local.name}-${each.key}"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "fn_basic" {
  for_each   = aws_iam_role.fn
  role       = each.value.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "orders_rw" {
  for_each = toset(["api", "reserve", "charge", "ship", "compensate"])
  role     = aws_iam_role.fn[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"], Resource = aws_dynamodb_table.orders.arn },
    ]
  })
}

resource "aws_iam_role_policy" "api_start" {
  role = aws_iam_role.fn["api"].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["states:StartExecution"], Resource = aws_sfn_state_machine.order.arn }]
  })
}

resource "aws_iam_role_policy" "notify_receipts" {
  role = aws_iam_role.fn["notify"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = "${aws_s3_bucket.receipts.arn}/*" },
      { Effect = "Allow", Action = ["ses:SendEmail"], Resource = "*" },
    ]
  })
}

# キューを処理する関数の受信権限
resource "aws_iam_role_policy" "consume" {
  for_each = local.queues
  role     = aws_iam_role.fn[each.value].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"], Resource = aws_sqs_queue.work[each.key].arn }]
  })
}

resource "aws_iam_role_policy" "stream_publish" {
  role = aws_iam_role.fn["stream"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:DescribeStream"], Resource = aws_dynamodb_table.orders.stream_arn },
      { Effect = "Allow", Action = ["events:PutEvents"], Resource = aws_cloudwatch_event_bus.orders.arn },
    ]
  })
}

resource "aws_lambda_function" "api" {
  function_name = "${local.name}-api"
  role          = aws_iam_role.fn["api"].arn
  runtime       = "nodejs20.x"
  handler       = "api.handler"
  filename      = "${path.module}/../_shared/lambda.zip"
  environment {
    variables = {
      TABLE         = aws_dynamodb_table.orders.name
      STATE_MACHINE = aws_sfn_state_machine.order.arn
    }
  }
}

resource "aws_lambda_function" "step" {
  for_each      = toset(local.steps)
  function_name = "${local.name}-${each.key}"
  role          = aws_iam_role.fn[each.key].arn
  runtime       = "nodejs20.x"
  handler       = "${each.key}.handler"
  filename      = "${path.module}/../_shared/lambda.zip"
  environment {
    variables = { TABLE = aws_dynamodb_table.orders.name }
  }
}

resource "aws_lambda_function" "stream" {
  function_name = "${local.name}-stream"
  role          = aws_iam_role.fn["stream"].arn
  runtime       = "nodejs20.x"
  handler       = "stream.handler"
  filename      = "${path.module}/../_shared/lambda.zip"
  environment {
    variables = { BUS = aws_cloudwatch_event_bus.orders.name }
  }
}

resource "aws_lambda_event_source_mapping" "stream" {
  event_source_arn  = aws_dynamodb_table.orders.stream_arn
  function_name     = aws_lambda_function.stream.arn
  starting_position = "LATEST"
}

# ---------- API Gateway（Cognito 認可） ----------

resource "aws_apigatewayv2_api" "main" {
  name          = local.name
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.main.id
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]
  name             = "cognito"
  jwt_configuration {
    audience = [aws_cognito_user_pool_client.main.id]
    issuer   = "https://${aws_cognito_user_pool.main.endpoint}"
  }
}

resource "aws_apigatewayv2_integration" "api" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.api.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "orders" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orders"
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api" {
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*"
}

# ---------- Step Functions: 失敗したら compensate に戻る ----------

resource "aws_iam_role" "sfn" {
  name = "${local.name}-sfn"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "states.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "sfn" {
  role = aws_iam_role.sfn.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["lambda:InvokeFunction"], Resource = [for s in local.steps : aws_lambda_function.step[s].arn] }]
  })
}

resource "aws_sfn_state_machine" "order" {
  name     = local.name
  role_arn = aws_iam_role.sfn.arn
  definition = jsonencode({
    StartAt = "validate"
    States = {
      validate   = { Type = "Task", Resource = aws_lambda_function.step["validate"].arn, Next = "reserve" }
      reserve    = { Type = "Task", Resource = aws_lambda_function.step["reserve"].arn, Next = "charge", Catch = [{ ErrorEquals = ["States.ALL"], Next = "compensate" }] }
      charge     = { Type = "Task", Resource = aws_lambda_function.step["charge"].arn, Next = "ship", Catch = [{ ErrorEquals = ["States.ALL"], Next = "compensate" }] }
      ship       = { Type = "Task", Resource = aws_lambda_function.step["ship"].arn, Next = "notify" }
      notify     = { Type = "Task", Resource = aws_lambda_function.step["notify"].arn, End = true }
      compensate = { Type = "Task", Resource = aws_lambda_function.step["compensate"].arn, End = true }
    }
  })
}

# ---------- EventBridge → SNS → SQS → Lambda と DLQ の連鎖 ----------

resource "aws_cloudwatch_event_bus" "orders" {
  name = local.name
}

resource "aws_cloudwatch_event_rule" "created" {
  name           = "${local.name}-created"
  event_bus_name = aws_cloudwatch_event_bus.orders.name
  event_pattern  = jsonencode({ source = ["orders"], "detail-type" = ["created"] })
}

resource "aws_cloudwatch_event_target" "topic" {
  rule           = aws_cloudwatch_event_rule.created.name
  event_bus_name = aws_cloudwatch_event_bus.orders.name
  arn            = aws_sns_topic.created.arn
}

resource "aws_sns_topic" "created" {
  name = "${local.name}-created"
}

resource "aws_sns_topic_policy" "created" {
  arn = aws_sns_topic.created.arn
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "events.amazonaws.com" }, Action = "sns:Publish", Resource = aws_sns_topic.created.arn }]
  })
}

resource "aws_sqs_queue" "dlq_final" {
  name = "${local.name}-final-dlq"
}

resource "aws_sqs_queue" "dlq" {
  for_each = local.queues
  name     = "${local.name}-${each.key}-dlq"
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq_final.arn
    maxReceiveCount     = 10
  })
}

resource "aws_sqs_queue" "work" {
  for_each = local.queues
  name     = "${local.name}-${each.key}"
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq[each.key].arn
    maxReceiveCount     = 3
  })
}

resource "aws_sqs_queue_policy" "work" {
  for_each  = local.queues
  queue_url = aws_sqs_queue.work[each.key].url
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "sns.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = aws_sqs_queue.work[each.key].arn
      Condition = { ArnEquals = { "aws:SourceArn" = aws_sns_topic.created.arn } }
    }]
  })
}

resource "aws_sns_topic_subscription" "work" {
  for_each  = local.queues
  topic_arn = aws_sns_topic.created.arn
  protocol  = "sqs"
  endpoint  = aws_sqs_queue.work[each.key].arn
}

resource "aws_lambda_event_source_mapping" "work" {
  for_each         = local.queues
  event_source_arn = aws_sqs_queue.work[each.key].arn
  function_name    = aws_lambda_function.step[each.value].arn
}

# ---------- 定期実行 ----------

resource "aws_iam_role" "scheduler" {
  name = "${local.name}-scheduler"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "scheduler.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "scheduler" {
  role = aws_iam_role.scheduler.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["states:StartExecution"], Resource = aws_sfn_state_machine.order.arn }]
  })
}

resource "aws_scheduler_schedule" "retry" {
  name                = "${local.name}-retry"
  schedule_expression = "rate(1 hour)"
  flexible_time_window {
    mode = "OFF"
  }
  target {
    arn      = aws_sfn_state_machine.order.arn
    role_arn = aws_iam_role.scheduler.arn
  }
}
