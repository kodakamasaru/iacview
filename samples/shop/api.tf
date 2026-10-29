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
