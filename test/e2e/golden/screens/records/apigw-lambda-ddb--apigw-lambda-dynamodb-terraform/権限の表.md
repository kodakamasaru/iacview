# apigw-lambda-ddb/apigw-lambda-dynamodb-terraform の権限の表

## 操作者で見る

API Gateway

#### http_lambda

ポリシー
api_gw

| 操作対象 | 許可内容 |
| --- | --- |
| apigw_lambda_ddb Lambda | 実行 |

Lambda

#### apigw_lambda_ddb

▲ 1
ロール
LambdaDdbPost
ポリシー
lambda-tf-pattern-ddb-post

| 操作対象 | 許可内容 |
| --- | --- |
| Movies DynamoDB | 書き込み 読み取り |
| すべてのリソース | ログ出力 |

## 操作対象で見る

DynamoDB

#### Movies

操作者
apigw_lambda_ddb Lambda
ロール
LambdaDdbPost
ポリシー
lambda-tf-pattern-ddb-post

| 許可内容 |
| --- |
| 書き込み 読み取り |

Lambda

#### apigw_lambda_ddb

▲ 1
操作者
http_lambda API Gateway
ポリシー
api_gw

| 許可内容 |
| --- |
| 実行 |

## ロールで見る

IAM Role

#### LambdaDdbPost

操作者
apigw_lambda_ddb Lambda
ポリシー
lambda-tf-pattern-ddb-post

| 操作対象 | 許可内容 |
| --- | --- |
| Movies DynamoDB | 書き込み 読み取り |
| すべてのリソース | ログ出力 |
