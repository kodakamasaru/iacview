# apigw-lambda-rds-proxy/apigw-http-api-lambda-rds-proxy-terraform/vpc-rds-setup の各リソースの詳細

EC2

#### this[0]

aws_instance.this[0]

##### 設定

**アウトバウンド**
すべての宛先 全ポート
全項目（10 件）
**ami**
ami-0c02fb55956c7d316
**associate_public_ip_address**
false
**get_password_data**
false
**instance_type**
t3.micro
**region**
us-east-1
**source_dest_check**
true
**subnet_id**
aws_subnet.app[0].id, aws_subnet.app（未確定）
**user_data**
random_password.db_password.result, aws_rds_cluster_instance.cluster_instance.endpoint, var.username, random_password.lambda_password.result, var.username（未確定）
**user_data_replace_on_change**
false
**vpc_security_group_ids**
aws_security_group.lambda_sg.id, aws_security_group.ec2.id（未確定）

##### つながり

###### 出力（2 件）

- RDS Proxy test-aurora-mysql tcp/3306 ネットワーク
- Aurora aurora-cluster-demo tcp/3306 ネットワーク

###### 関連（6 件）

- subnet app-subnet-1
- random_password db_password
- rds_cluster_instance aurora-cluster-demo-1
- random_password lambda_password
- security_group lambda-vpc-access
- security_group internet_out

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_instance.this[0] main.tf:221

```
resource "aws_instance" "this" {
  ami           = var.ami_id
  instance_type = "t3.micro"
  count = 1
  vpc_security_group_ids = [aws_security_group.lambda_sg.id, aws_security_group.ec2.id]
  subnet_id = aws_subnet.app[0].id
  associate_public_ip_address = false
  depends_on = [aws_rds_cluster_instance.cluster_instance, aws_secretsmanager_secret_version.sversion, aws_secretsmanager_secret_version.sversion1]
  user_data = "********"
}
```

---

Aurora

#### aurora-cluster-demo

aws_rds_cluster.aurora_mysql

##### 設定

**アウトバウンド**
すべての宛先 全ポート
全項目（18 件）
**availability_zones**
us-east-1a, us-east-1b, us-east-1c
**backup_retention_period**
5
**cluster_identifier**
aurora-cluster-demo
**copy_tags_to_snapshot**
false
**database_name**
mydb
**db_subnet_group_name**
aws_db_subnet_group.default.id（未確定）
**delete_automated_backups**
true
**enable_global_write_forwarding**
false
**enable_http_endpoint**
false
**enable_local_write_forwarding**
false
**engine**
aurora-mysql
**engine_mode**
provisioned
**engine_version**
5.7.mysql_aurora.2.11.2
**master_password**
random_password.db_password.result（未確定）
**master_username**
admin
**preferred_backup_window**
07:00-09:00
**region**
us-east-1
**vpc_security_group_ids**
aws_security_group.db_mysql.id（未確定）

##### つながり

###### 入力（3 件）

- Private subnet NAT tcp/3306 ネットワーク
- EC2 this[0] tcp/3306 ネットワーク
- RDS Proxy test-aurora-mysql proxy 依存

###### 関連（5 件）

- db_subnet_group db main
- random_password db_password
- security_group allow_mysql
- db_proxy_target db_cluster
- rds_cluster_instance aurora-cluster-demo-1

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_rds_cluster.aurora_mysql main.tf:197

```
resource "aws_rds_cluster" "aurora_mysql" {
  cluster_identifier      = "aurora-cluster-demo"
  engine                  = "aurora-mysql"
  engine_version          = "5.7.mysql_aurora.2.11.2"
  availability_zones      = ["us-east-1a", "us-east-1b", "us-east-1c"]
  db_subnet_group_name    = aws_db_subnet_group.default.id
  database_name           = "mydb"
  master_username         = "admin"
  master_password         = "********"
  backup_retention_period = 5
  preferred_backup_window = "07:00-09:00"
  skip_final_snapshot     = true
  vpc_security_group_ids  = [aws_security_group.db_mysql.id]
}
```

---

RDS Proxy

#### test-aurora-mysql

aws_db_proxy.mysql_proxy

##### 設定

**インバウンド**
Private subnet NAT → tcp/3306
**アウトバウンド**
すべての宛先 全ポート
全項目（17 件）
**auth**
**1**
**auth_scheme**
SECRETS
**description**
RDS Proxy with IAM auth for lambda
**iam_auth**
REQUIRED
**secret_arn**
aws_secretsmanager_secret.aurora-mysql-secret.arn（未確定）
**2**
**auth_scheme**
SECRETS
**description**
RDS Proxy with IAM auth for master user
**iam_auth**
REQUIRED
**secret_arn**
aws_secretsmanager_secret.lambda_secret.arn（未確定）
**debug_logging**
true
**engine_family**
MYSQL
**idle_client_timeout**
1800
**name**
test-aurora-mysql
**region**
us-east-1
**require_tls**
true
**role_arn**
aws_iam_role.rds_proxy.arn（未確定）
**vpc_security_group_ids**
aws_security_group.db_mysql.id（未確定）
**vpc_subnet_ids**
aws_subnet.app[0].id, aws_subnet.app, aws_subnet.app[1].id, aws_subnet.app（未確定）

##### つながり

###### 入力（1 件）

- EC2 this[0] tcp/3306 ネットワーク

###### 出力（3 件）

- Aurora aurora-cluster-demo proxy 依存
- Secrets Manager aurora-mysql-secret 認証情報 依存 secretsmanager:GetSecretValue 権限
- Secrets Manager lambda_secret 認証情報 依存 secretsmanager:GetSecretValue 権限

###### 関連（7 件）

- IAM Role rds_proxy
- security_group allow_mysql
- subnet app-subnet-1
- subnet app-subnet-2
- db_proxy_default_target_group default
- db_proxy_endpoint aurora
- db_proxy_target db_cluster

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_db_proxy.mysql_proxy main.tf:282

```
resource "aws_db_proxy" "mysql_proxy" {
  name                   = var.rds_proxy_name
  debug_logging          = true
  engine_family          = "MYSQL"
  idle_client_timeout    = 1800
  require_tls            = true
  role_arn               = aws_iam_role.rds_proxy.arn
  vpc_security_group_ids = [aws_security_group.db_mysql.id]
  vpc_subnet_ids         = [aws_subnet.app[0].id, aws_subnet.app[1].id]

  auth {
    auth_scheme = "SECRETS"
    description = "RDS Proxy with IAM auth for master user"
    iam_auth    = "REQUIRED"
    secret_arn  = aws_secretsmanager_secret.aurora-mysql-secret.arn
  }
  
  auth {
    auth_scheme = "SECRETS"
    description = "RDS Proxy with IAM auth for lambda"
    iam_auth    = "REQUIRED"
    secret_arn  = aws_secretsmanager_secret.lambda_secret.arn
  }
  depends_on = [aws_cloudwatch_log_group.this]
}
```

---

Internet Gateway

#### poc_vpc_igw

aws_internet_gateway.poc_vpc_igw

##### 設定

**region**
us-east-1
**vpc_id**
aws_vpc.poc_vpc.id（未確定）

##### つながり

###### 入力（2 件）

- NAT Gateway poc_nat_gwy 0.0.0.0/0 ネットワーク
- Internet Internet ネットワーク

###### 関連（1 件）

- route_table public_rt

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_internet_gateway.poc_vpc_igw main.tf:77

```
resource "aws_internet_gateway" "poc_vpc_igw" {
  vpc_id = aws_vpc.poc_vpc.id

}
```

---

NAT Gateway

#### poc_nat_gwy

us-east-1a（単一 AZ）
aws_nat_gateway.poc_nat_gwy

##### 設定

**配置サブネット**
public-subnet-1
**AZ**
us-east-1a
**接続タイプ**
public
**冗長性**
単一 AZ
全項目（4 件）
**allocation_id**
aws_eip.nat_eip.id（未確定）
**connectivity_type**
public
**region**
us-east-1
**subnet_id**
aws_subnet.public[0].id, aws_subnet.public（未確定）

##### つながり

###### 入力（1 件）

- Private subnet NAT 0.0.0.0/0 ネットワーク

###### 出力（1 件）

- Internet Gateway poc_vpc_igw 0.0.0.0/0 ネットワーク

###### 関連（3 件）

- eip nat_eip
- subnet public-subnet-1
- route_table private_rt

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_nat_gateway.poc_nat_gwy main.tf:84

```
resource "aws_nat_gateway" "poc_nat_gwy" {
  subnet_id     = aws_subnet.public[0].id
  allocation_id = aws_eip.nat_eip.id
  depends_on = [aws_internet_gateway.poc_vpc_igw, aws_eip.nat_eip]
}
```

---

VPC

#### poc_vpc

10.0.0.0/16
aws_vpc.poc_vpc

##### 設定

**CIDR**
10.0.0.0/16
**DNS ホスト名**
未確定
**DNS 解決**
有効
全項目（4 件）
**cidr_block**
10.0.0.0/16
**enable_dns_support**
true
**instance_tenancy**
default
**region**
us-east-1

##### つながり

###### 関連（12 件）

- route_table private_rt
- route_table public_rt
- security_group allow_mysql
- security_group internet_out
- security_group lambda-vpc-access
- subnet app-subnet-1
- subnet app-subnet-2
- subnet db-subnet-1
- subnet db-subnet-2
- subnet db-subnet-3
- subnet public-subnet-1
- subnet public-subnet-2

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_vpc.poc_vpc main.tf:39

```
resource "aws_vpc" "poc_vpc" {
  cidr_block       = var.vpc_cidr
  instance_tenancy = "default"
}
```

---

IAM Role

#### rds_proxy

trust: rds
aws_iam_role.rds_proxy

##### 設定

**信頼する相手**
rds.amazonaws.com
**マネージドポリシー**
aws_iam_policy.rds_proxy_iam
**外部の対象**
arn:aws:kms:${var.aws_region}:${local.account_id}:key/aws/secretsmanager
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
rds.amazonaws.com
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

- RDS Proxy test-aurora-mysql サービスロール 権限の利用

###### 出力（2 件）

- Secrets Manager lambda_secret secretsmanager:GetSecretValue 許可
- Secrets Manager aurora-mysql-secret secretsmanager:GetSecretValue 許可

###### 関連（2 件）

- random_string random
- iam_role_policy_attachment rds_policy

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_iam_role.rds_proxy main.tf:341

```
resource "aws_iam_role" "rds_proxy" {
  name = "RdsProxyRole-${random_string.random.id}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action = "sts:AssumeRole"
      Effect = "Allow"
      Sid    = ""
      Principal = {
        Service = "rds.amazonaws.com"
      }
      }
    ]
  })
}
```

---

Secrets Manager

#### aurora-mysql-secret

ローテーションなし
aws_secretsmanager_secret.aurora-mysql-secret

##### 設定

**ローテーション**
未設定
**削除までの猶予**
0日
全項目（3 件）
**name**
aurora-mysql-secret
**recovery_window_in_days**
0
**region**
us-east-1

##### つながり

###### 入力（1 件）

- RDS Proxy test-aurora-mysql 認証情報 依存 secretsmanager:GetSecretValue 権限

###### 関連（2 件）

- iam_policy rds_proxy_iam
- secretsmanager_secret_version sversion1

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_secretsmanager_secret.aurora-mysql-secret main.tf:267

```
resource "aws_secretsmanager_secret" "aurora-mysql-secret" {
  name = "aurora-mysql-secret"
  recovery_window_in_days = 0
}
```

---

Secrets Manager

#### lambda_secret

ローテーションなし
aws_secretsmanager_secret.lambda_secret

##### 設定

**ローテーション**
未設定
**削除までの猶予**
0日
全項目（3 件）
**name**
lambda_secret
**recovery_window_in_days**
0
**region**
us-east-1

##### つながり

###### 入力（1 件）

- RDS Proxy test-aurora-mysql 認証情報 依存 secretsmanager:GetSecretValue 権限

###### 関連（2 件）

- iam_policy rds_proxy_iam
- secretsmanager_secret_version sversion

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_secretsmanager_secret.lambda_secret main.tf:252

```
resource "aws_secretsmanager_secret" "lambda_secret" {
  name = "lambda_secret"
  recovery_window_in_days = 0
}
```
