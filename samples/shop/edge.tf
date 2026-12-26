# 入口: WAF → CloudFront（静的サイト / ALB / API Gateway）、ALB（web / admin / catalog）、Cognito

# ---------- WAF ----------

resource "aws_wafv2_web_acl" "cloudfront" {
  provider = aws.us_east_1
  name     = "${local.name}-cloudfront"
  scope    = "CLOUDFRONT"
  default_action {
    allow {}
  }
  rule {
    name     = "common"
    priority = 1
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesCommonRuleSet"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "common"
      sampled_requests_enabled   = true
    }
  }
  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "${local.name}-cloudfront"
    sampled_requests_enabled   = true
  }
}

resource "aws_wafv2_web_acl" "alb" {
  name  = "${local.name}-alb"
  scope = "REGIONAL"
  default_action {
    allow {}
  }
  rule {
    name     = "rate-limit"
    priority = 1
    action {
      block {}
    }
    statement {
      rate_based_statement {
        limit              = 2000
        aggregate_key_type = "IP"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "rate-limit"
      sampled_requests_enabled   = true
    }
  }
  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "${local.name}-alb"
    sampled_requests_enabled   = true
  }
}

resource "aws_wafv2_web_acl_association" "alb" {
  resource_arn = aws_lb.main.arn
  web_acl_arn  = aws_wafv2_web_acl.alb.arn
}

# ---------- CloudFront ----------

resource "aws_cloudfront_origin_access_control" "static" {
  name                              = "${local.name}-static"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_distribution" "main" {
  enabled             = true
  default_root_object = "index.html"
  web_acl_id          = aws_wafv2_web_acl.cloudfront.arn

  origin {
    origin_id                = "static"
    domain_name              = aws_s3_bucket.this["static"].bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.static.id
  }

  origin {
    origin_id   = "app"
    domain_name = aws_lb.main.dns_name
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  origin {
    origin_id   = "api"
    domain_name = replace(aws_apigatewayv2_api.public.api_endpoint, "https://", "")
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id       = "static"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = "658327ea-f89d-4fab-a63d-7e88639e58f6"
  }

  ordered_cache_behavior {
    path_pattern           = "/app/*"
    target_origin_id       = "app"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
  }

  ordered_cache_behavior {
    path_pattern           = "/api/*"
    target_origin_id       = "api"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
  }

  logging_config {
    bucket = aws_s3_bucket.this["logs"].bucket_domain_name
    prefix = "cloudfront/"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

resource "aws_s3_bucket_policy" "static" {
  bucket = aws_s3_bucket.this["static"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.this["static"].arn}/*"
      Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.main.arn } }
    }]
  })
}

# ---------- ALB ----------

resource "aws_lb" "main" {
  name               = "${local.name}-alb"
  load_balancer_type = "application"
  subnets            = aws_subnet.public[*].id
  security_groups    = [aws_security_group.alb.id]
  access_logs {
    bucket  = aws_s3_bucket.this["logs"].id
    prefix  = "alb"
    enabled = true
  }
}

resource "aws_lb_target_group" "app" {
  for_each    = { web = 3000, admin = 3000, catalog = 8080 }
  name        = "${local.name}-${each.key}"
  port        = each.value
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id
  health_check {
    path    = "/health"
    matcher = "200"
  }
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.main.arn
  port              = 443
  protocol          = "HTTPS"
  certificate_arn   = "arn:aws:acm:${local.region}:${local.account_id}:certificate/00000000-0000-0000-0000-000000000000"
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.app["web"].arn
  }
}

resource "aws_lb_listener_rule" "admin" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 10
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.app["admin"].arn
  }
  condition {
    path_pattern {
      values = ["/app/admin/*"]
    }
  }
}

resource "aws_lb_listener_rule" "catalog" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 20
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.app["catalog"].arn
  }
  condition {
    path_pattern {
      values = ["/app/catalog/*"]
    }
  }
}

# ---------- Cognito ----------

resource "aws_cognito_user_pool" "customers" {
  name = "${local.name}-customers"
  lambda_config {
    post_confirmation = module.fn_post_confirmation.arn
  }
}

resource "aws_cognito_user_pool_client" "web" {
  name         = "${local.name}-web"
  user_pool_id = aws_cognito_user_pool.customers.id
}

resource "aws_lambda_permission" "cognito_post_confirmation" {
  action        = "lambda:InvokeFunction"
  function_name = module.fn_post_confirmation.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.customers.arn
}

# 公開 API: HTTP API（Cognito の JWT で認可）→ Lambda 8 本。Cognito のサインアップ後の処理も Lambda
locals {
  in_vpc = {
    subnet_ids         = aws_subnet.app[*].id
    security_group_ids = [aws_security_group.lambda.id]
  }
  api_invoker = { principal = "apigateway.amazonaws.com", source_arn = "${aws_apigatewayv2_api.public.execution_arn}/*/*" }
  db_user_arn = "arn:aws:rds-db:${local.region}:${local.account_id}:dbuser:prx-*/app"
}

resource "aws_apigatewayv2_api" "public" {
  name          = "${local.name}-public"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.public.id
  name             = "cognito"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]
  jwt_configuration {
    audience = [aws_cognito_user_pool_client.web.id]
    issuer   = "https://cognito-idp.${local.region}.amazonaws.com/${aws_cognito_user_pool.customers.id}"
  }
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.public.id
  name        = "$default"
  auto_deploy = true
}

locals {
  # ルート → Lambda。認可が要るものは auth = true
  routes = {
    "GET /products"      = { fn = module.fn_product_list, auth = false }
    "GET /products/{id}" = { fn = module.fn_product_detail, auth = false }
    "GET /search"        = { fn = module.fn_search, auth = false }
    "GET /cart"          = { fn = module.fn_cart_get, auth = true }
    "PUT /cart"          = { fn = module.fn_cart_update, auth = true }
    "POST /orders"       = { fn = module.fn_order_create, auth = true }
    "GET /orders/{id}"   = { fn = module.fn_order_get, auth = true }
    "GET /me"            = { fn = module.fn_user_profile, auth = true }
  }
}

resource "aws_apigatewayv2_integration" "route" {
  for_each               = local.routes
  api_id                 = aws_apigatewayv2_api.public.id
  integration_type       = "AWS_PROXY"
  integration_uri        = each.value.fn.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "route" {
  for_each           = local.routes
  api_id             = aws_apigatewayv2_api.public.id
  route_key          = each.key
  target             = "integrations/${aws_apigatewayv2_integration.route[each.key].id}"
  authorization_type = each.value.auth ? "JWT" : "NONE"
  authorizer_id      = each.value.auth ? aws_apigatewayv2_authorizer.cognito.id : null
}

# ---------- Lambda（API） ----------

module "fn_product_list" {
  source      = "./modules/fn"
  name        = "${local.name}-product-list"
  description = "商品一覧"
  env         = { PRODUCTS_TABLE = aws_dynamodb_table.products.name }
  statements  = [{ actions = ["dynamodb:Query", "dynamodb:Scan"], resources = [aws_dynamodb_table.products.arn] }]
  invokers    = { api = local.api_invoker }
}

module "fn_product_detail" {
  source      = "./modules/fn"
  name        = "${local.name}-product-detail"
  description = "商品詳細。閲覧イベントをクリックストリームに送る"
  env         = { PRODUCTS_TABLE = aws_dynamodb_table.products.name, CLICKSTREAM = aws_kinesis_stream.clickstream.name }
  statements = [
    { actions = ["dynamodb:GetItem"], resources = [aws_dynamodb_table.products.arn] },
    { actions = ["kinesis:PutRecord"], resources = [aws_kinesis_stream.clickstream.arn] },
  ]
  invokers = { api = local.api_invoker }
}

module "fn_search" {
  source      = "./modules/fn"
  name        = "${local.name}-search"
  description = "商品検索（OpenSearch）"
  env         = { SEARCH_ENDPOINT = aws_opensearch_domain.products.endpoint }
  statements  = [{ actions = ["es:ESHttpGet", "es:ESHttpPost"], resources = ["${aws_opensearch_domain.products.arn}/*"] }]
  vpc         = local.in_vpc
  invokers    = { api = local.api_invoker }
}

module "fn_cart_get" {
  source      = "./modules/fn"
  name        = "${local.name}-cart-get"
  description = "カートの取得"
  env         = { CARTS_TABLE = aws_dynamodb_table.carts.name }
  statements  = [{ actions = ["dynamodb:GetItem"], resources = [aws_dynamodb_table.carts.arn] }]
  invokers    = { api = local.api_invoker }
}

module "fn_cart_update" {
  source      = "./modules/fn"
  name        = "${local.name}-cart-update"
  description = "カートの更新（在庫を確認する）"
  env         = { CARTS_TABLE = aws_dynamodb_table.carts.name, INVENTORY_TABLE = aws_dynamodb_table.inventory.name }
  statements = [
    { actions = ["dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"], resources = [aws_dynamodb_table.carts.arn] },
    { actions = ["dynamodb:GetItem"], resources = [aws_dynamodb_table.inventory.arn] },
  ]
  invokers = { api = local.api_invoker }
}

module "fn_order_create" {
  source      = "./modules/fn"
  name        = "${local.name}-order-create"
  description = "注文の作成: Aurora に書いて、注文ワークフローを起動し、注文イベントを流す"
  env = {
    DB_HOST      = aws_db_proxy.orders.endpoint
    CARTS_TABLE  = aws_dynamodb_table.carts.name
    WORKFLOW_ARN = aws_sfn_state_machine.order.arn
    ORDER_TOPIC  = aws_sns_topic.order_events.arn
  }
  statements = [
    { actions = ["rds-db:connect"], resources = [local.db_user_arn] },
    { actions = ["dynamodb:GetItem", "dynamodb:DeleteItem"], resources = [aws_dynamodb_table.carts.arn] },
    { actions = ["states:StartExecution"], resources = [aws_sfn_state_machine.order.arn] },
    { actions = ["sns:Publish"], resources = [aws_sns_topic.order_events.arn] },
  ]
  vpc      = local.in_vpc
  invokers = { api = local.api_invoker }
}

module "fn_order_get" {
  source      = "./modules/fn"
  name        = "${local.name}-order-get"
  description = "注文の参照"
  env         = { DB_HOST = aws_db_proxy.orders.endpoint }
  statements  = [{ actions = ["rds-db:connect"], resources = [local.db_user_arn] }]
  vpc         = local.in_vpc
  invokers    = { api = local.api_invoker }
}

module "fn_user_profile" {
  source      = "./modules/fn"
  name        = "${local.name}-user-profile"
  description = "会員情報"
  env         = { USER_POOL_ID = aws_cognito_user_pool.customers.id, DB_HOST = aws_db_proxy.orders.endpoint }
  statements = [
    { actions = ["cognito-idp:AdminGetUser"], resources = [aws_cognito_user_pool.customers.arn] },
    { actions = ["rds-db:connect"], resources = [local.db_user_arn] },
  ]
  vpc      = local.in_vpc
  invokers = { api = local.api_invoker }
}

module "fn_post_confirmation" {
  source      = "./modules/fn"
  name        = "${local.name}-post-confirmation"
  description = "Cognito のサインアップ確認後に会員レコードを作る"
  env         = { DB_HOST = aws_db_proxy.orders.endpoint }
  statements  = [{ actions = ["rds-db:connect"], resources = [local.db_user_arn] }]
  vpc         = local.in_vpc
}
