# apigw-lambda-ddb/apigw-lambda-dynamodb-terraform の各リソースの詳細

API Gateway

#### http_lambda

aws_apigatewayv2_api.http_lambda

##### 設定

**ルートの認証**
なし 1
全項目（5 件）
**api_key_selection_expression**
$request.header.x-api-key
**name**
var.apigw_name, random_string.random.id（未確定）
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

- Lambda apigw_lambda_ddb POST /movies 依存 lambda:InvokeFunction 権限

###### 関連（5 件）

- random_string random
- apigatewayv2_integration apigw_lambda
- apigatewayv2_route post
- apigatewayv2_stage $default
- lambda_permission api_gw

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_apigatewayv2_api.http_lambda main.tf:170

```
resource "aws_apigatewayv2_api" "http_lambda" {
  name          = "${var.apigw_name}-${random_string.random.id}"
  protocol_type = "HTTP"
}
```

---

Lambda

#### apigw_lambda_ddb

python3.14 · x86_64 · 128MB / 3秒
aws_lambda_function.apigw_lambda_ddb

##### 問題（1 件）

- ▲ 無制限の権限（logs:CreateLogGroup/CreateLogStream/PutLogEvents）（broad-permission）

##### 設定

**ランタイム**
python3.14
**メモリ**
128 MB
**タイムアウト**
3秒
**環境変数**
DDB_TABLE = Movies
全項目（14 件）
**description**
serverlessland pattern
**environment**
**variables**
**DDB_TABLE**
Movies
**function_name**
var.lambda_name, random_string.random.id（未確定）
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
src.zip
**timeout**
3

##### つながり

###### 入力（1 件）

- API Gateway http_lambda POST /movies 依存 lambda:InvokeFunction 権限

###### 出力（1 件）

- DynamoDB Movies dynamodb:PutItem/UpdateItem/GetItem 依存 dynamodb:GetItem/PutItem/UpdateItem 権限

###### 関連（6 件）

- IAM Role LambdaDdbPost
- random_string random
- s3_object this
- archive_file lambda_zip
- apigatewayv2_integration apigw_lambda
- lambda_permission api_gw

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_lambda_function.apigw_lambda_ddb main.tf:85

```
resource "aws_lambda_function" "apigw_lambda_ddb" {
  function_name = "${var.lambda_name}-${random_string.random.id}"
  description = "serverlessland pattern"

  s3_bucket = aws_s3_bucket.lambda_bucket.id
  s3_key    = aws_s3_object.this.key

  runtime = "python3.14"
  handler = "app.lambda_handler"

  source_code_hash = data.archive_file.lambda_zip.output_base64sha256

  role = aws_iam_role.lambda_exec.arn
  
  environment {
    variables = {
      DDB_TABLE = var.dynamodb_table
    }
  }
  depends_on = [aws_cloudwatch_log_group.lambda_logs]
  
}
```

---

DynamoDB

#### Movies

プロビジョンド · PK: year / SK: title
aws_dynamodb_table.movie_table

##### 設定

**キャパシティ**
プロビジョンド（R 20 / W 20）
**キー**
PK: year / SK: title
**暗号化**
AWS 所有キー
全項目（11 件）
**attribute**
**1**
**name**
title
**type**
S
**2**
**name**
year
**type**
N
**billing_mode**
PROVISIONED
**hash_key**
year
**name**
Movies
**range_key**
title
**read_capacity**
20
**region**
us-east-1
**write_capacity**
20

##### つながり

###### 入力（1 件）

- Lambda apigw_lambda_ddb dynamodb:PutItem/UpdateItem/GetItem 依存 dynamodb:GetItem/PutItem/UpdateItem 権限

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_dynamodb_table.movie_table main.tf:30

```
resource "aws_dynamodb_table" "movie_table" {
  name           = var.dynamodb_table
  billing_mode   = "PROVISIONED"
  read_capacity  = 20
  write_capacity = 20
  hash_key       = "year"
  range_key      = "title"

  attribute {
    name = "year"
    type = "N"
  }
  
  attribute {
    name = "title"
    type = "S"
  }

}
```

---

S3

#### lambda_bucket

SSE-S3（既定） · 公開ブロック
aws_s3_bucket.lambda_bucket

##### 設定

**暗号化**
SSE-S3（既定）
**バージョニング**
無効
**パブリックアクセス**
すべてブロック
全項目（2 件）
**bucket_prefix**
apigw-lambda-ddb
**region**
us-east-1

##### つながり

###### 関連（2 件）

- s3_bucket_public_access_block private_bucket
- s3_object this

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_s3_bucket.lambda_bucket main.tf:54

```
resource "aws_s3_bucket" "lambda_bucket" {
  bucket_prefix = var.s3_bucket_prefix
  force_destroy = true
}
```

---

IAM Role

#### LambdaDdbPost

trust: lambda
aws_iam_role.lambda_exec

##### 設定

**信頼する相手**
lambda.amazonaws.com
**マネージドポリシー**
lambda-tf-pattern-ddb-post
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
LambdaDdbPost
**path**
/

##### つながり

###### 入力（1 件）

- Lambda apigw_lambda_ddb 実行ロール 権限の利用

###### 出力（1 件）

- DynamoDB Movies dynamodb:GetItem/PutItem/UpdateItem 許可

###### 関連（1 件）

- iam_role_policy_attachment lambda_policy

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_iam_role.lambda_exec main.tf:114

```
resource "aws_iam_role" "lambda_exec" {
  name = "LambdaDdbPost"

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
