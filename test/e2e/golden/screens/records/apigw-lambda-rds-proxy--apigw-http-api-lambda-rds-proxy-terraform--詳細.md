# apigw-lambda-rds-proxy/apigw-http-api-lambda-rds-proxy-terraform の各リソースの詳細

API Gateway

#### apigw-http-lambda-rds-proxy

aws_apigatewayv2_api.this

##### 設定

**ルートの認証**
なし 1
全項目（5 件）
**api_key_selection_expression**
$request.header.x-api-key
**name**
apigw-http-lambda-rds-proxy
**protocol_type**
HTTP
**region**
us-east-1
**route_selection_expression**
$request.method $request.path

##### つながり

###### 入力（1 件）

- Internet Internet HTTP 依存

###### 出力（1 件）

- Lambda rds_proxy_function $default 依存 lambda:InvokeFunction 権限

###### 関連（5 件）

- apigatewayv2_integration lambda
- apigatewayv2_route any
- apigatewayv2_stage $default
- cloudwatch_log_group /aws/api_gw/apigw-http-lambda-rds-proxy
- lambda_permission api_gw

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_apigatewayv2_api.this main.tf:196

```
resource "aws_apigatewayv2_api" "this" {
  name          = "apigw-http-lambda-rds-proxy"
  protocol_type = "HTTP"
}
```

---

Lambda

#### rds_proxy_function

python3.14 · x86_64 · 128MB / 60秒
aws_lambda_function.rds_proxy_function

##### 問題（1 件）

- ▲ 無制限の権限（logs:CreateLogGroup/CreateLogStream/PutLogEvents ほか 5 件）（broad-permission）

##### 設定

**ランタイム**
python3.14
**メモリ**
128 MB
**タイムアウト**
60秒
**環境変数**
database = dbname
port = 3306
rds_endpoint = proxy.proxy-example.us-east-1.rds.amazonaws.com
region = us-east-1
username = (sensitive)
全項目（21 件）
**description**
function to access RDS Aurora via RDS proxy endpoint
**environment**
**variables**
**database**
dbname
**port**
3306
**rds_endpoint**
proxy.proxy-example.us-east-1.rds.amazonaws.com
**region**
us-east-1
**username**
(sensitive)
**function_name**
random_string.random.id（未確定）
**handler**
app.lambda_handler
**memory_size**
128
**package_type**
Zip
**publish**
false
**region**
us-east-1
**reserved_concurrent_executions**
-1
**role**
aws_iam_role.lambda_exec.arn（未確定）
**runtime**
python3.14
**s3_bucket**
aws_s3_bucket.lambda_bucket.id（未確定）
**s3_key**
source.zip
**timeout**
60
**vpc_config**
**ipv6_allowed_for_dual_stack**
false
**security_group_ids**
sg-0123456789abcdef0
**subnet_ids**
subnet-0123456789abcdef0, subnet-0123456789abcdef1

##### つながり

###### 入力（1 件）

- API Gateway apigw-http-lambda-rds-proxy $default 依存 lambda:InvokeFunction 権限

###### 関連（8 件）

- IAM Role lambda_exec
- secretsmanager_secret_version creds
- random_string random
- s3_object lambda
- archive_file lambda_source
- apigatewayv2_integration lambda
- cloudwatch_log_group rds_proxy_function
- lambda_permission api_gw

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_lambda_function.rds_proxy_function main.tf:98

```
resource "aws_lambda_function" "rds_proxy_function" {
  function_name = "rds_proxy_function-${random_string.random.id}"

  s3_bucket = aws_s3_bucket.lambda_bucket.id
  s3_key    = aws_s3_object.lambda.key

  runtime = "python3.14"
  handler = "app.lambda_handler"

  source_code_hash = data.archive_file.lambda_source.output_base64sha256
  
  description = "function to access RDS Aurora via RDS proxy endpoint"

  role = aws_iam_role.lambda_exec.arn
  timeout = 60
  
  vpc_config {
    subnet_ids         = var.vpc_subnets
    security_group_ids = [var.security_group]
  }
  
  environment {
    variables = "********"
  }
  
}
```

---

S3

#### lambda-rdsproxy

SSE-S3（既定） · 公開ブロックなし
aws_s3_bucket.lambda_bucket

##### 設定

**暗号化**
SSE-S3（既定）
**バージョニング**
無効
**パブリックアクセス**
ブロックなし
全項目（3 件）
**bucket_prefix**
lambda-rdsproxy
**region**
us-east-1
**tags**
**Name**
lambda-rdsproxy

##### つながり

###### 関連（2 件）

- s3_bucket_acl private_bucket
- s3_object lambda

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_s3_bucket.lambda_bucket main.tf:52

```
resource "aws_s3_bucket" "lambda_bucket" {
  bucket_prefix = var.bucket_name
  force_destroy = true
  tags = {
    Name        = "${var.bucket_name}"
  }
}
```

---

IAM Role

#### lambda_exec

trust: lambda
aws_iam_role.lambda_exec

##### 設定

**信頼する相手**
lambda.amazonaws.com
**マネージドポリシー**
aws_iam_policy.lambda-exec-role
**外部の対象**
arn:aws:rds-db:us-east-1:123456789012:dbuser:prx-0123456789abcdef0/*
**最大セッション**
1時間
全項目（7 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Effect**
Allow
**Principal**
**Service**
lambda.amazonaws.com
**Version**
2012-10-17
**max_session_duration**
3600
**name**
random_string.random.id（未確定）
**path**
/

##### つながり

###### 入力（1 件）

- Lambda rds_proxy_function 実行ロール 権限の利用

###### 関連（2 件）

- random_string random
- iam_role_policy_attachment lambda_policy

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_iam_role.lambda_exec main.tf:137

```
resource "aws_iam_role" "lambda_exec" {
  name = "LambdaRdsProxyRole-${random_string.random.id}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action = "sts:AssumeRole"
      Effect = "Allow"
      Sid    = ""
      Principal = {
        Service = "lambda.amazonaws.com"
      }
      }
    ]
  })
}
```
