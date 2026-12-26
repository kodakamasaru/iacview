# apigw-lambda-rds-proxy/apigw-http-api-lambda-rds-proxy-terraform/vpc-rds-setup の権限の表

## 操作者で見る

操作者

#### すべての RDS

ロール
rds_proxy
ポリシー
rds_proxy_iam

| 操作対象 | 許可内容 |
| --- | --- |
| lambda_secret Secrets Manager aurora-mysql-secret Secrets Manager | 読み取り |
| arn:aws:kms:${var.aws_region}:${local.account_id}:key/aws/secretsmanager | 読み取り |

RDS Proxy

#### test-aurora-mysql

ロール
rds_proxy
ポリシー
rds_proxy_iam

| 操作対象 | 許可内容 |
| --- | --- |
| lambda_secret Secrets Manager aurora-mysql-secret Secrets Manager | 読み取り |
| arn:aws:kms:${var.aws_region}:${local.account_id}:key/aws/secretsmanager | 読み取り |

## 操作対象で見る

Secrets Manager

#### aurora-mysql-secret

操作者
test-aurora-mysql RDS Proxy すべての RDS RDS
ロール
rds_proxy
ポリシー
rds_proxy_iam

| 許可内容 |
| --- |
| 読み取り |

Secrets Manager

#### lambda_secret

操作者
test-aurora-mysql RDS Proxy すべての RDS RDS
ロール
rds_proxy
ポリシー
rds_proxy_iam

| 許可内容 |
| --- |
| 読み取り |

操作対象

#### arn:aws:kms:${var.aws_region}:${local.account_id}:key/aws/secretsmanager

操作者
test-aurora-mysql RDS Proxy すべての RDS RDS
ロール
rds_proxy
ポリシー
rds_proxy_iam

| 許可内容 |
| --- |
| 読み取り |

## ロールで見る

IAM Role

#### rds_proxy

操作者
test-aurora-mysql RDS Proxy すべての RDS RDS
ポリシー
rds_proxy_iam

| 操作対象 | 許可内容 |
| --- | --- |
| lambda_secret Secrets Manager aurora-mysql-secret Secrets Manager | 読み取り |
| arn:aws:kms:${var.aws_region}:${local.account_id}:key/aws/secretsmanager | 読み取り |
