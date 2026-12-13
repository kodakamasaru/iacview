# apigw-lambda-rds-proxy/apigw-http-api-lambda-rds-proxy-terraform の権限の表

## 操作者で見る

API Gateway

#### apigw-http-lambda-rds-proxy

ポリシー
api_gw

| 操作対象 | 許可内容 |
| --- | --- |
| rds_proxy_function Lambda | 実行 |

Lambda

#### rds_proxy_function

▲ 1
ロール
lambda_exec
ポリシー
lambda-exec-role

| 操作対象 | 許可内容 |
| --- | --- |
| arn:aws:rds-db:us-east-1:123456789012:dbuser:prx-0123456789abcdef0/* | 実行 |
| すべてのリソース | ログ出力 VPC 接続 |

## 操作対象で見る

Lambda

#### rds_proxy_function

▲ 1
操作者
apigw-http-lambda-rds-proxy API Gateway
ポリシー
api_gw

| 許可内容 |
| --- |
| 実行 |

操作対象

#### arn:aws:rds-db:us-east-1:123456789012:dbuser:prx-0123456789abcdef0/*

操作者
rds_proxy_function Lambda
ロール
lambda_exec
ポリシー
lambda-exec-role

| 許可内容 |
| --- |
| 実行 |

## ロールで見る

IAM Role

#### lambda_exec

操作者
rds_proxy_function Lambda
ポリシー
lambda-exec-role

| 操作対象 | 許可内容 |
| --- | --- |
| arn:aws:rds-db:us-east-1:123456789012:dbuser:prx-0123456789abcdef0/* | 実行 |
| すべてのリソース | ログ出力 VPC 接続 |
