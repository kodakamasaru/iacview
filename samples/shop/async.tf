# 非同期処理: 注文イベント（SNS → SQS → Lambda）、注文ワークフロー（Step Functions）、
# イベントバス（EventBridge）、スケジュール（Scheduler）、S3 イベント、DynamoDB Streams

# ---------- 注文イベント: SNS → SQS（DLQ 付き）→ Lambda ----------

resource "aws_sns_topic" "order_events" {
  name              = "${local.name}-order-events"
  kms_master_key_id = aws_kms_key.data.arn
}

locals {
  consumers = ["payment", "inventory", "notification", "analytics"]
}

resource "aws_sqs_queue" "dlq" {
  for_each = toset(local.consumers)
  name     = "${local.name}-${each.key}-dlq"
}

resource "aws_sqs_queue" "consumer" {
  for_each                   = toset(local.consumers)
  name                       = "${local.name}-${each.key}"
  visibility_timeout_seconds = 120
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq[each.key].arn
    maxReceiveCount     = 5
  })
}

resource "aws_sns_topic_subscription" "consumer" {
  for_each             = toset(local.consumers)
  topic_arn            = aws_sns_topic.order_events.arn
  protocol             = "sqs"
  endpoint             = aws_sqs_queue.consumer[each.key].arn
  raw_message_delivery = true
}

resource "aws_sqs_queue_policy" "consumer" {
  for_each  = toset(local.consumers)
  queue_url = aws_sqs_queue.consumer[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "sns.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = aws_sqs_queue.consumer[each.key].arn
      Condition = { ArnEquals = { "aws:SourceArn" = aws_sns_topic.order_events.arn } }
    }]
  })
}

locals {
  consume = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
}

module "fn_payment_worker" {
  source      = "./modules/fn"
  name        = "${local.name}-payment-worker"
  description = "決済代行サービスに課金する"
  env         = { PAYMENT_SECRET = aws_secretsmanager_secret.payment_api.name }
  statements = [
    { actions = local.consume, resources = [aws_sqs_queue.consumer["payment"].arn] },
    { actions = ["secretsmanager:GetSecretValue"], resources = [aws_secretsmanager_secret.payment_api.arn] },
  ]
}

module "fn_inventory_worker" {
  source      = "./modules/fn"
  name        = "${local.name}-inventory-worker"
  description = "在庫を引き当てる"
  env         = { INVENTORY_TABLE = aws_dynamodb_table.inventory.name }
  statements = [
    { actions = local.consume, resources = [aws_sqs_queue.consumer["inventory"].arn] },
    { actions = ["dynamodb:UpdateItem"], resources = [aws_dynamodb_table.inventory.arn] },
  ]
}

module "fn_notification_worker" {
  source      = "./modules/fn"
  name        = "${local.name}-notification-worker"
  description = "注文確認メールを送る"
  statements = [
    { actions = local.consume, resources = [aws_sqs_queue.consumer["notification"].arn] },
    { actions = ["ses:SendEmail"], resources = ["arn:aws:ses:${local.region}:${local.account_id}:identity/shop.example.com"] },
  ]
}

module "fn_analytics_ingest" {
  source      = "./modules/fn"
  name        = "${local.name}-analytics-ingest"
  description = "注文イベントを分析基盤に送る"
  env         = { DELIVERY_STREAM = aws_kinesis_firehose_delivery_stream.orders.name }
  statements = [
    { actions = local.consume, resources = [aws_sqs_queue.consumer["analytics"].arn] },
    { actions = ["firehose:PutRecord", "firehose:PutRecordBatch"], resources = [aws_kinesis_firehose_delivery_stream.orders.arn] },
  ]
}

resource "aws_lambda_event_source_mapping" "consumer" {
  for_each = {
    payment      = module.fn_payment_worker.function_name
    inventory    = module.fn_inventory_worker.function_name
    notification = module.fn_notification_worker.function_name
    analytics    = module.fn_analytics_ingest.function_name
  }
  event_source_arn = aws_sqs_queue.consumer[each.key].arn
  function_name    = each.value
  batch_size       = 10
}

# ---------- 注文ワークフロー: Step Functions → Lambda 5 本 ----------

module "fn_validate_order" {
  source      = "./modules/fn"
  name        = "${local.name}-validate-order"
  description = "注文内容を検証する"
  env         = { DB_HOST = aws_db_proxy.orders.endpoint }
  statements  = [{ actions = ["rds-db:connect"], resources = [local.db_user_arn] }]
  vpc         = local.in_vpc
}

module "fn_reserve_stock" {
  source      = "./modules/fn"
  name        = "${local.name}-reserve-stock"
  description = "在庫を確保する"
  env         = { INVENTORY_TABLE = aws_dynamodb_table.inventory.name }
  statements  = [{ actions = ["dynamodb:UpdateItem", "dynamodb:GetItem"], resources = [aws_dynamodb_table.inventory.arn] }]
}

module "fn_charge_payment" {
  source      = "./modules/fn"
  name        = "${local.name}-charge-payment"
  description = "与信を取る"
  env         = { PAYMENT_SECRET = aws_secretsmanager_secret.payment_api.name }
  statements  = [{ actions = ["secretsmanager:GetSecretValue"], resources = [aws_secretsmanager_secret.payment_api.arn] }]
}

module "fn_ship_order" {
  source      = "./modules/fn"
  name        = "${local.name}-ship-order"
  description = "出荷を依頼し、出荷イベントをバスに流す"
  env         = { DB_HOST = aws_db_proxy.orders.endpoint, EVENT_BUS = aws_cloudwatch_event_bus.shop.name }
  statements = [
    { actions = ["rds-db:connect"], resources = [local.db_user_arn] },
    { actions = ["events:PutEvents"], resources = [aws_cloudwatch_event_bus.shop.arn] },
  ]
  vpc = local.in_vpc
}

module "fn_compensate" {
  source      = "./modules/fn"
  name        = "${local.name}-compensate"
  description = "失敗時に在庫と与信を戻す"
  env         = { INVENTORY_TABLE = aws_dynamodb_table.inventory.name, PAYMENT_SECRET = aws_secretsmanager_secret.payment_api.name }
  statements = [
    { actions = ["dynamodb:UpdateItem"], resources = [aws_dynamodb_table.inventory.arn] },
    { actions = ["secretsmanager:GetSecretValue"], resources = [aws_secretsmanager_secret.payment_api.arn] },
  ]
}

resource "aws_iam_role" "sfn" {
  name = "${local.name}-order-workflow"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "states.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "sfn" {
  role = aws_iam_role.sfn.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "lambda:InvokeFunction"
      Resource = [module.fn_validate_order.arn, module.fn_reserve_stock.arn, module.fn_charge_payment.arn, module.fn_ship_order.arn, module.fn_compensate.arn]
    }]
  })
}

resource "aws_sfn_state_machine" "order" {
  name     = "${local.name}-order-workflow"
  role_arn = aws_iam_role.sfn.arn
  definition = jsonencode({
    StartAt = "Validate"
    States = {
      Validate   = { Type = "Task", Resource = module.fn_validate_order.arn, Next = "Reserve" }
      Reserve    = { Type = "Task", Resource = module.fn_reserve_stock.arn, Next = "Charge", Catch = [{ ErrorEquals = ["States.ALL"], Next = "Compensate" }] }
      Charge     = { Type = "Task", Resource = module.fn_charge_payment.arn, Next = "Ship", Catch = [{ ErrorEquals = ["States.ALL"], Next = "Compensate" }] }
      Ship       = { Type = "Task", Resource = module.fn_ship_order.arn, End = true }
      Compensate = { Type = "Task", Resource = module.fn_compensate.arn, End = true }
    }
  })
}

# ---------- イベントバス: 価格変更・出荷 ----------

resource "aws_cloudwatch_event_bus" "shop" {
  name = "${local.name}-events"
}

resource "aws_cloudwatch_event_rule" "price_changed" {
  name           = "${local.name}-price-changed"
  event_bus_name = aws_cloudwatch_event_bus.shop.name
  event_pattern  = jsonencode({ "detail-type" = ["PriceChanged"] })
}

resource "aws_cloudwatch_event_rule" "order_shipped" {
  name           = "${local.name}-order-shipped"
  event_bus_name = aws_cloudwatch_event_bus.shop.name
  event_pattern  = jsonencode({ "detail-type" = ["OrderShipped"] })
}

module "fn_price_sync" {
  source      = "./modules/fn"
  name        = "${local.name}-price-sync"
  description = "価格の変更を商品テーブルに反映する"
  env         = { PRODUCTS_TABLE = aws_dynamodb_table.products.name }
  statements  = [{ actions = ["dynamodb:UpdateItem"], resources = [aws_dynamodb_table.products.arn] }]
  invokers    = { events = { principal = "events.amazonaws.com", source_arn = aws_cloudwatch_event_rule.price_changed.arn } }
}

resource "aws_cloudwatch_event_target" "price_sync" {
  rule           = aws_cloudwatch_event_rule.price_changed.name
  event_bus_name = aws_cloudwatch_event_bus.shop.name
  arn            = module.fn_price_sync.arn
}

resource "aws_cloudwatch_event_target" "shipped_notification" {
  rule           = aws_cloudwatch_event_rule.order_shipped.name
  event_bus_name = aws_cloudwatch_event_bus.shop.name
  arn            = aws_sqs_queue.consumer["notification"].arn
}

# ---------- スケジュール: 日次レポート ----------

module "fn_daily_report" {
  source      = "./modules/fn"
  name        = "${local.name}-daily-report"
  description = "前日の売上を集計して Athena に投げ、結果を S3 に置く"
  env         = { WORKGROUP = aws_athena_workgroup.bi.name, REPORT_BUCKET = aws_s3_bucket.this["athena_results"].bucket }
  statements = [
    { actions = ["athena:StartQueryExecution", "athena:GetQueryResults"], resources = [aws_athena_workgroup.bi.arn] },
    { actions = ["s3:GetObject", "s3:PutObject"], resources = ["${aws_s3_bucket.this["athena_results"].arn}/*"] },
    { actions = ["s3:GetObject"], resources = ["${aws_s3_bucket.this["lake_curated"].arn}/*"] },
  ]
  timeout = 300
}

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
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "lambda:InvokeFunction", Resource = module.fn_daily_report.arn },
      { Effect = "Allow", Action = "ecs:RunTask", Resource = aws_ecs_task_definition.export.arn_without_revision },
      { Effect = "Allow", Action = "iam:PassRole", Resource = [aws_iam_role.ecs_execution.arn, aws_iam_role.task["export"].arn] },
    ]
  })
}

resource "aws_scheduler_schedule" "daily_report" {
  name                = "${local.name}-daily-report"
  schedule_expression = "cron(0 1 * * ? *)"
  flexible_time_window {
    mode = "OFF"
  }
  target {
    arn      = module.fn_daily_report.arn
    role_arn = aws_iam_role.scheduler.arn
  }
}

# ---------- S3 イベント: アップロード画像の縮小 ----------

module "fn_image_resize" {
  source      = "./modules/fn"
  name        = "${local.name}-image-resize"
  description = "アップロードされた画像を縮小して商品画像バケットに置く"
  env         = { OUTPUT_BUCKET = aws_s3_bucket.this["images"].bucket }
  statements = [
    { actions = ["s3:GetObject"], resources = ["${aws_s3_bucket.this["uploads"].arn}/*"] },
    { actions = ["s3:PutObject"], resources = ["${aws_s3_bucket.this["images"].arn}/*"] },
  ]
  memory   = 2048
  invokers = { s3 = { principal = "s3.amazonaws.com", source_arn = aws_s3_bucket.this["uploads"].arn } }
}

resource "aws_s3_bucket_notification" "uploads" {
  bucket = aws_s3_bucket.this["uploads"].id
  lambda_function {
    lambda_function_arn = module.fn_image_resize.arn
    events              = ["s3:ObjectCreated:*"]
  }
}

# ---------- DynamoDB Streams: 商品の変更を検索インデックスに反映 ----------

module "fn_search_indexer" {
  source      = "./modules/fn"
  name        = "${local.name}-search-indexer"
  description = "商品の変更を OpenSearch に反映する"
  env         = { SEARCH_ENDPOINT = aws_opensearch_domain.products.endpoint }
  statements = [
    { actions = ["dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:DescribeStream", "dynamodb:ListStreams"], resources = [aws_dynamodb_table.products.stream_arn] },
    { actions = ["es:ESHttpPut", "es:ESHttpPost", "es:ESHttpDelete"], resources = ["${aws_opensearch_domain.products.arn}/*"] },
  ]
  vpc = local.in_vpc
}

resource "aws_lambda_event_source_mapping" "products_stream" {
  event_source_arn  = aws_dynamodb_table.products.stream_arn
  function_name     = module.fn_search_indexer.function_name
  starting_position = "LATEST"
}
