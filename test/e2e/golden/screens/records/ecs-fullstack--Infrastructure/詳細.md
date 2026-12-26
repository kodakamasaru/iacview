# ecs-fullstack/Infrastructure の各リソースの詳細

ALB

#### alb-demo-cli

internet-facing · HTTP:80
module.alb_client.aws_alb.alb[0]

##### 設定

**スキーム**
internet-facing
**リスナー**
HTTP:80 → tg-demo-c-b
**アイドルタイムアウト**
30秒
**不正なヘッダーを破棄**
無効
**削除保護**
無効
**アウトバウンド**
すべての宛先 全ポート
全項目（17 件）
**client_keep_alive**
3600
**desync_mitigation_mode**
defensive
**drop_invalid_header_fields**
false
**enable_deletion_protection**
false
**enable_http2**
true
**enable_tls_version_and_cipher_suite_headers**
false
**enable_waf_fail_open**
false
**enable_xff_client_port**
false
**enable_zonal_shift**
false
**idle_timeout**
30
**internal**
false
**load_balancer_type**
application
**name**
alb-demo-cli
**preserve_host_header**
false
**security_groups**
var.security_group（未確定）
**subnets**
var.subnets[0], var.subnets, var.subnets[1], var.subnets（未確定）
**xff_header_processing_mode**
append

##### つながり

###### 入力（2 件）

- Internet Gateway igw_demo tcp/80 ネットワーク
- Internet Internet HTTP :80 依存

###### 出力（1 件）

- ECS Service Service-demo-client tcp/80 ネットワーク HTTP :80 依存

###### 関連（4 件）

- security_group alb-demo-client
- subnet public_subnet_0_demo
- subnet public_subnet_1_demo
- lb_listener http_listener[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.alb_client.aws_alb.alb[0] Modules/ALB/main.tf:8

```
resource "aws_alb" "alb" {
  count              = var.create_alb == true ? 1 : 0
  name               = "alb-${var.name}"
  subnets            = [var.subnets[0], var.subnets[1]]
  security_groups    = [var.security_group]
  load_balancer_type = "application"
  internal           = false
  enable_http2       = true
  idle_timeout       = 30
}
```

---

ALB

#### alb-demo-ser

internet-facing · HTTP:80
module.alb_server.aws_alb.alb[0]

##### 設定

**スキーム**
internet-facing
**リスナー**
HTTP:80 → tg-demo-s-b
**アイドルタイムアウト**
30秒
**不正なヘッダーを破棄**
無効
**削除保護**
無効
**アウトバウンド**
すべての宛先 全ポート
全項目（17 件）
**client_keep_alive**
3600
**desync_mitigation_mode**
defensive
**drop_invalid_header_fields**
false
**enable_deletion_protection**
false
**enable_http2**
true
**enable_tls_version_and_cipher_suite_headers**
false
**enable_waf_fail_open**
false
**enable_xff_client_port**
false
**enable_zonal_shift**
false
**idle_timeout**
30
**internal**
false
**load_balancer_type**
application
**name**
alb-demo-ser
**preserve_host_header**
false
**security_groups**
var.security_group（未確定）
**subnets**
var.subnets[0], var.subnets, var.subnets[1], var.subnets（未確定）
**xff_header_processing_mode**
append

##### つながり

###### 入力（2 件）

- Internet Gateway igw_demo tcp/80 ネットワーク
- Internet Internet HTTP :80 依存

###### 出力（1 件）

- ECS Service Service-demo-server tcp/3001 ネットワーク HTTP :3001 依存

###### 関連（4 件）

- security_group alb-demo-server
- subnet public_subnet_0_demo
- subnet public_subnet_1_demo
- lb_listener http_listener[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.alb_server.aws_alb.alb[0] Modules/ALB/main.tf:8

```
resource "aws_alb" "alb" {
  count              = var.create_alb == true ? 1 : 0
  name               = "alb-${var.name}"
  subnets            = [var.subnets[0], var.subnets[1]]
  security_groups    = [var.security_group]
  load_balancer_type = "application"
  internal           = false
  enable_http2       = true
  idle_timeout       = 30
}
```

---

SNS

#### sns-demo

module.sns.aws_sns_topic.sns_notifications

##### 設定

**content_based_deduplication**
false
**fifo_topic**
false
**name**
sns-demo

##### つながり

###### 関連（2 件）

- codedeploy_deployment_group codedeploy_client
- codedeploy_deployment_group codedeploy_server

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.sns.aws_sns_topic.sns_notifications Modules/SNS/main.tf:8

```
resource "aws_sns_topic" "sns_notifications" {
  name = var.sns_name
}
```

---

ECS Service

#### Service-demo-client

Fargate · 0.25 vCPU / 0.5 GB · ×1
module.ecs_service_client.aws_ecs_service.ecs_service

##### 問題（1 件）

- ▲ 無制限の権限（iam:PassRole, s3:GetObject/ListBucket）（broad-permission）

##### 設定

**起動タイプ**
Fargate
**タスク数**
1
**CPU / メモリ**
0.25 vCPU / 0.5 GB
**イメージ**
未確定
**ヘルスチェック**
HTTP / → 200（15秒ごと、3回失敗で除外）
**猶予期間**
10秒
**パブリック IP**
無効
**ECS Exec**
無効
**アウトバウンド**
すべての宛先 全ポート
全項目（19 件）
**availability_zone_rebalancing**
DISABLED
**cluster**
var.ecs_cluster_id（未確定）
**deployment_controller**
**type**
CODE_DEPLOY
**deployment_maximum_percent**
200
**deployment_minimum_healthy_percent**
100
**desired_count**
1
**enable_ecs_managed_tags**
false
**enable_execute_command**
false
**health_check_grace_period_seconds**
10
**launch_type**
FARGATE
**load_balancer**
**container_name**
Container-client
**container_port**
80
**target_group_arn**
var.arn_target_group（未確定）
**name**
Service-demo-client
**network_configuration**
**assign_public_ip**
false
**security_groups**
var.arn_security_group（未確定）
**subnets**
var.subnets_id[0], var.subnets_id, var.subnets_id[1], var.subnets_id（未確定）
**scheduling_strategy**
REPLICA
**task_definition**
var.arn_task_definition（未確定）

##### つながり

###### 入力（1 件）

- ALB alb-demo-cli tcp/80 ネットワーク HTTP :80 依存

###### 出力（2 件）

- DynamoDB assets-table-demo dynamodb:BatchGetItem/Describe*/GetItem ほか 3 件 権限
- S3 2 個 s3:GetObject/ListBucket 権限

###### 関連（9 件）

- IAM Role ECS-task-Role
- IAM Role ECS-task-excecution-Role
- ecs_cluster Cluster-demo
- lb_target_group tg-demo-c-b
- security_group ecs-task-demo-client
- subnet private_subnet_client_0_demo
- subnet private_subnet_client_1_demo
- ECS タスク定義 task-definition-demo-client
- codedeploy_deployment_group codedeploy_client

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_service_client.aws_ecs_service.ecs_service Modules/ECS/Service/main.tf:8

```
resource "aws_ecs_service" "ecs_service" {
  name                              = "Service-${var.name}"
  cluster                           = var.ecs_cluster_id
  task_definition                   = var.arn_task_definition
  desired_count                     = var.desired_tasks
  health_check_grace_period_seconds = 10
  launch_type                       = "FARGATE"

  network_configuration {
    security_groups = [var.arn_security_group]
    subnets         = [var.subnets_id[0], var.subnets_id[1]]
  }

  load_balancer {
    target_group_arn = var.arn_target_group
    container_name   = var.container_name
    container_port   = var.container_port
  }

  deployment_controller {
    type = "CODE_DEPLOY"
  }

  lifecycle {
    // to avoid changes generated by autoscaling or new CodeDeploy changes
    ignore_changes = [desired_count, task_definition, load_balancer]
  }

}
```

---

ECS Service

#### Service-demo-server

Fargate · 0.25 vCPU / 0.5 GB · ×1
module.ecs_service_server.aws_ecs_service.ecs_service

##### 問題（1 件）

- ▲ 無制限の権限（iam:PassRole, s3:GetObject/ListBucket）（broad-permission）

##### 設定

**起動タイプ**
Fargate
**タスク数**
1
**CPU / メモリ**
0.25 vCPU / 0.5 GB
**イメージ**
未確定
**ヘルスチェック**
HTTP /status → 200（15秒ごと、3回失敗で除外）
**猶予期間**
10秒
**パブリック IP**
無効
**ECS Exec**
無効
**アウトバウンド**
すべての宛先 全ポート
全項目（19 件）
**availability_zone_rebalancing**
DISABLED
**cluster**
var.ecs_cluster_id（未確定）
**deployment_controller**
**type**
CODE_DEPLOY
**deployment_maximum_percent**
200
**deployment_minimum_healthy_percent**
100
**desired_count**
1
**enable_ecs_managed_tags**
false
**enable_execute_command**
false
**health_check_grace_period_seconds**
10
**launch_type**
FARGATE
**load_balancer**
**container_name**
Container-server
**container_port**
3001
**target_group_arn**
var.arn_target_group（未確定）
**name**
Service-demo-server
**network_configuration**
**assign_public_ip**
false
**security_groups**
var.arn_security_group（未確定）
**subnets**
var.subnets_id[0], var.subnets_id, var.subnets_id[1], var.subnets_id（未確定）
**scheduling_strategy**
REPLICA
**task_definition**
var.arn_task_definition（未確定）

##### つながり

###### 入力（1 件）

- ALB alb-demo-ser tcp/3001 ネットワーク HTTP :3001 依存

###### 出力（2 件）

- DynamoDB assets-table-demo dynamodb:BatchGetItem/Describe*/GetItem ほか 3 件 権限
- S3 2 個 s3:GetObject/ListBucket 権限

###### 関連（9 件）

- IAM Role ECS-task-Role
- IAM Role ECS-task-excecution-Role
- ecs_cluster Cluster-demo
- lb_target_group tg-demo-s-b
- security_group ecs-task-demo-server
- subnet private_subnet_server_0_demo
- subnet private_subnet_server_1_demo
- ECS タスク定義 task-definition-demo-server
- codedeploy_deployment_group codedeploy_server

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_service_server.aws_ecs_service.ecs_service Modules/ECS/Service/main.tf:8

```
resource "aws_ecs_service" "ecs_service" {
  name                              = "Service-${var.name}"
  cluster                           = var.ecs_cluster_id
  task_definition                   = var.arn_task_definition
  desired_count                     = var.desired_tasks
  health_check_grace_period_seconds = 10
  launch_type                       = "FARGATE"

  network_configuration {
    security_groups = [var.arn_security_group]
    subnets         = [var.subnets_id[0], var.subnets_id[1]]
  }

  load_balancer {
    target_group_arn = var.arn_target_group
    container_name   = var.container_name
    container_port   = var.container_port
  }

  deployment_controller {
    type = "CODE_DEPLOY"
  }

  lifecycle {
    // to avoid changes generated by autoscaling or new CodeDeploy changes
    ignore_changes = [desired_count, task_definition, load_balancer]
  }

}
```

---

ECS タスク定義

#### task-definition-demo-client

module.ecs_taks_definition_client.aws_ecs_task_definition.ecs_task_definition

##### 設定

**container_definitions**
var.name, var.region, var.docker_repo, var.container_name, var.container_port, var.container_port（未確定）
**cpu**
256
**execution_role_arn**
var.execution_role_arn（未確定）
**family**
task-definition-demo-client
**memory**
512
**network_mode**
awsvpc
**requires_compatibilities**
FARGATE
**task_role_arn**
var.task_role_arn（未確定）

##### つながり

###### 入力（1 件）

- ECR repo-client イメージ 成果物

###### 出力（1 件）

- ECS Service Service-demo-client タスク定義 成果物

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_taks_definition_client.aws_ecs_task_definition.ecs_task_definition Modules/ECS/TaskDefinition/main.tf:8

```
resource "aws_ecs_task_definition" "ecs_task_definition" {
  family                   = "task-definition-${var.name}"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = var.cpu
  memory                   = var.memory
  execution_role_arn       = var.execution_role_arn
  task_role_arn            = var.task_role_arn

  container_definitions = <<DEFINITION
    [
      {
        "logConfiguration": {
            "logDriver": "awslogs",
            "secretOptions": null,
            "options": {
              "awslogs-group": "/ecs/task-definition-${var.name}",
              "awslogs-region": "${var.region}",
              "awslogs-stream-prefix": "ecs"
            }
          },
        "cpu": 0,
        "image": "${var.docker_repo}",
        "name": "${var.container_name}",
        "networkMode": "awsvpc",
        "portMappings": [
          {
            "containerPort": ${var.container_port},
            "hostPort": ${var.container_port}
          }
        ]
        }
    ]
    DEFINITION
}
```

---

ECS タスク定義

#### task-definition-demo-server

module.ecs_taks_definition_server.aws_ecs_task_definition.ecs_task_definition

##### 設定

**container_definitions**
var.name, var.region, var.docker_repo, var.container_name, var.container_port, var.container_port（未確定）
**cpu**
256
**execution_role_arn**
var.execution_role_arn（未確定）
**family**
task-definition-demo-server
**memory**
512
**network_mode**
awsvpc
**requires_compatibilities**
FARGATE
**task_role_arn**
var.task_role_arn（未確定）

##### つながり

###### 入力（1 件）

- ECR repo-server イメージ 成果物

###### 出力（1 件）

- ECS Service Service-demo-server タスク定義 成果物

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_taks_definition_server.aws_ecs_task_definition.ecs_task_definition Modules/ECS/TaskDefinition/main.tf:8

```
resource "aws_ecs_task_definition" "ecs_task_definition" {
  family                   = "task-definition-${var.name}"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = var.cpu
  memory                   = var.memory
  execution_role_arn       = var.execution_role_arn
  task_role_arn            = var.task_role_arn

  container_definitions = <<DEFINITION
    [
      {
        "logConfiguration": {
            "logDriver": "awslogs",
            "secretOptions": null,
            "options": {
              "awslogs-group": "/ecs/task-definition-${var.name}",
              "awslogs-region": "${var.region}",
              "awslogs-stream-prefix": "ecs"
            }
          },
        "cpu": 0,
        "image": "${var.docker_repo}",
        "name": "${var.container_name}",
        "networkMode": "awsvpc",
        "portMappings": [
          {
            "containerPort": ${var.container_port},
            "hostPort": ${var.container_port}
          }
        ]
        }
    ]
    DEFINITION
}
```

---

DynamoDB

#### assets-table-demo

オンデマンド · PK: id
module.dynamodb_table.aws_dynamodb_table.dynamodb_table

##### 設定

**キャパシティ**
オンデマンド
**キー**
PK: id
**暗号化**
AWS 所有キー
全項目（5 件）
**attribute**
**name**
id
**type**
N
**billing_mode**
PAY_PER_REQUEST
**hash_key**
id
**name**
assets-table-demo

##### つながり

###### 入力（2 件）

- ECS Service Service-demo-client dynamodb:BatchGetItem/Describe*/GetItem ほか 3 件 権限
- ECS Service Service-demo-server dynamodb:BatchGetItem/Describe*/GetItem ほか 3 件 権限

###### 関連（1 件）

- iam_policy_document role_policy_ecs_task_role

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.dynamodb_table.aws_dynamodb_table.dynamodb_table Modules/Dynamodb/main.tf:8

```
resource "aws_dynamodb_table" "dynamodb_table" {
  name         = var.name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = var.hash_key
  range_key    = var.range_key

  dynamic "attribute" {
    for_each = var.attributes
    content {
      name = attribute.value.name
      type = attribute.value.type
    }
  }

}
```

---

S3

#### s3_bucket (s3_assets)

SSE-S3（既定） · 公開ブロックなし
s3_bucket · module.s3_assets.aws_s3_bucket.s3_bucket

##### 設定

**暗号化**
SSE-S3（既定）
**バージョニング**
無効
**パブリックアクセス**
ブロックなし
全項目（3 件）
**acl**
private
**bucket**
var.bucket_name（未確定）
**tags**
var.bucket_name（未確定）

##### つながり

###### 関連（1 件）

- random_id RANDOM_ID

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.s3_assets.aws_s3_bucket.s3_bucket Modules/S3/main.tf:8

```
resource "aws_s3_bucket" "s3_bucket" {
  bucket        = var.bucket_name
  acl           = "private"
  force_destroy = true
  tags = {
    Name = var.bucket_name
  }
}
```

---

S3

#### s3_bucket (s3_codepipeline)

SSE-S3（既定） · 公開ブロックなし
s3_bucket · module.s3_codepipeline.aws_s3_bucket.s3_bucket

##### 設定

**暗号化**
SSE-S3（既定）
**バージョニング**
無効
**パブリックアクセス**
ブロックなし
全項目（3 件）
**acl**
private
**bucket**
var.bucket_name（未確定）
**tags**
var.bucket_name（未確定）

##### つながり

###### 入力（1 件）

- CodePipeline pipeline-demo アーティファクト 依存

###### 関連（1 件）

- random_id RANDOM_ID

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.s3_codepipeline.aws_s3_bucket.s3_bucket Modules/S3/main.tf:8

```
resource "aws_s3_bucket" "s3_bucket" {
  bucket        = var.bucket_name
  acl           = "private"
  force_destroy = true
  tags = {
    Name = var.bucket_name
  }
}
```

---

Internet Gateway

#### igw_demo

module.networking.aws_internet_gateway.igw

##### 設定

**tags**
**Name**
igw_demo
**vpc_id**
aws_vpc.aws_vpc.id（未確定）

##### つながり

###### 入力（2 件）

- NAT Gateway nat_demo 0.0.0.0/0 ネットワーク
- Internet Internet ネットワーク

###### 出力（2 件）

- ALB alb-demo-cli tcp/80 ネットワーク
- ALB alb-demo-ser tcp/80 ネットワーク

###### 関連（1 件）

- route_table public_rt_demo

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.networking.aws_internet_gateway.igw Modules/Networking/main.tf:60

```
resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.aws_vpc.id
  tags = {
    Name = "igw_${var.name}"
  }
}
```

---

NAT Gateway

#### nat_demo

us-east-1a（単一 AZ）
module.networking.aws_nat_gateway.natgw

##### 設定

**配置サブネット**
public_subnet_0_demo
**AZ**
us-east-1a
**接続タイプ**
public
**冗長性**
単一 AZ
全項目（4 件）
**allocation_id**
aws_eip.eip.id（未確定）
**connectivity_type**
public
**subnet_id**
aws_subnet.public_subnets[0].id, aws_subnet.public_subnets（未確定）
**tags**
**Name**
nat_demo

##### つながり

###### 入力（1 件）

- Private subnet NAT 0.0.0.0/0 ネットワーク

###### 出力（1 件）

- Internet Gateway igw_demo 0.0.0.0/0 ネットワーク

###### 関連（3 件）

- eip eip-demo
- subnet public_subnet_0_demo
- route_table private_rt_demo

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.networking.aws_nat_gateway.natgw Modules/Networking/main.tf:91

```
resource "aws_nat_gateway" "natgw" {
  allocation_id = aws_eip.eip.id
  subnet_id     = aws_subnet.public_subnets[0].id
  tags = {
    Name = "nat_${var.name}"
  }
}
```

---

VPC

#### vpc_demo

10.120.0.0/16
module.networking.aws_vpc.aws_vpc

##### 設定

**CIDR**
10.120.0.0/16
**DNS ホスト名**
有効
**DNS 解決**
有効
全項目（5 件）
**cidr_block**
10.120.0.0/16
**enable_dns_hostnames**
true
**enable_dns_support**
true
**instance_tenancy**
default
**tags**
**Name**
vpc_demo

##### つながり

###### 関連（18 件）

- route_table public_rt_demo
- route_table_association rt_assoc_pub_subnets[0]
- route_table_association rt_assoc_pub_subnets[1]
- route_table private_rt_demo
- subnet private_subnet_client_0_demo
- subnet private_subnet_client_1_demo
- subnet private_subnet_server_0_demo
- subnet private_subnet_server_1_demo
- subnet public_subnet_0_demo
- subnet public_subnet_1_demo
- security_group alb-demo-client
- security_group alb-demo-server
- security_group ecs-task-demo-client
- security_group ecs-task-demo-server
- lb_target_group tg-demo-c-b
- lb_target_group tg-demo-c-g
- lb_target_group tg-demo-s-b
- lb_target_group tg-demo-s-g

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.networking.aws_vpc.aws_vpc Modules/Networking/main.tf:9

```
resource "aws_vpc" "aws_vpc" {
  cidr_block           = var.cidr[0]
  instance_tenancy     = "default"
  enable_dns_hostnames = true
  enable_dns_support   = true
  tags = {
    Name = "vpc_${var.name}"
  }
}
```

---

IAM Role

#### CodeDeploy-Role

trust: codedeploy
module.codedeploy_role.aws_iam_role.codedeploy_role[0]

##### 設定

**信頼する相手**
codedeploy.amazonaws.com
**マネージドポリシー**
arn:aws:iam::aws:policy/AWSCodeDeployRoleForECS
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
codedeploy.amazonaws.com
**Version**
2012-10-17
**max_session_duration**
3600
**name**
CodeDeploy-Role
**path**
/

##### つながり

###### 出力（1 件）

- 定義済みの権限 AWSCodeDeployRoleForECS 定義済みの権限

###### 関連（3 件）

- codedeploy_deployment_group codedeploy_client
- iam_role_policy_attachment codedeploy_attachment[0]
- codedeploy_deployment_group codedeploy_server

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.codedeploy_role.aws_iam_role.codedeploy_role[0] Modules/IAM/main.tf:93

```
resource "aws_iam_role" "codedeploy_role" {
  count              = var.create_codedeploy_role == true ? 1 : 0
  name               = var.name
  assume_role_policy = <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "",
      "Effect": "Allow",
      "Principal": {
        "Service": "codedeploy.amazonaws.com"
      },
      "Action": "sts:AssumeRole"
    }
  ]
}
EOF

}
```

---

IAM Role

#### DevOps-Role

trust: codebuild, codedeploy, codepipeline
module.devops_role.aws_iam_role.devops_role[0]

##### 設定

**信頼する相手**
codebuild.amazonaws.com
codedeploy.amazonaws.com
codepipeline.amazonaws.com
**マネージドポリシー**
Policy-devops-demo
**最大セッション**
1時間
全項目（8 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Effect**
Allow
**Principal**
**Service**
codebuild.amazonaws.com, codedeploy.amazonaws.com, codepipeline.amazonaws.com
**Version**
2012-10-17
**max_session_duration**
3600
**name**
DevOps-Role
**path**
/
**tags**
**Name**
DevOps-Role

##### つながり

###### 入力（3 件）

- CodeBuild codebuild-demo-client サービスロール 権限の利用
- CodeBuild codebuild-demo-server サービスロール 権限の利用
- CodePipeline pipeline-demo サービスロール 権限の利用

###### 出力（11 件）

- CodeBuild codebuild-demo-client codebuild:BatchGetBuildBatches/BatchGetBuilds/StartBuild ほか 2 件 許可
- CodeBuild codebuild-demo-server codebuild:BatchGetBuildBatches/BatchGetBuilds/StartBuild ほか 2 件 許可
- CodeDeploy Deploy-demo-server codedeploy:CreateDeployment/GetApplication/GetApplicationRevision ほか 3 件 許可
- CodeDeploy Deploy-demo-client codedeploy:CreateDeployment/GetApplication/GetApplicationRevision ほか 3 件 許可
- ECR repo-server ecr:BatchCheckLayerAvailability/BatchGetImage/CompleteLayerUpload ほか 4 件 許可
- ECR repo-client ecr:BatchCheckLayerAvailability/BatchGetImage/CompleteLayerUpload ほか 4 件 許可
- S3 すべての S3 s3:GetBucketAcl/GetObject/GetObjectVersion ほか 2 件 全リソース許可
- CodeBuild すべての CodeBuild codebuild:ListBuilds 全リソース許可
- CodeDeploy すべての CodeDeploy codedeploy:CreateDeploymentConfig/CreateDeploymentGroup/GetDeploymentConfig ほか 6 件 全リソース許可
- ECS すべての ECS ecs:CreateTaskSet/DeleteTaskSet/DeregisterContainerInstance ほか 16 件 全リソース許可
- IAM すべての IAM iam:PassRole 全リソース許可

###### 関連（1 件）

- iam_role_policy_attachment attachment2[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.devops_role.aws_iam_role.devops_role[0] Modules/IAM/main.tf:64

```
resource "aws_iam_role" "devops_role" {
  count              = var.create_devops_role == true ? 1 : 0
  name               = var.name
  assume_role_policy = <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Service": [
          "codebuild.amazonaws.com",
          "codedeploy.amazonaws.com",
          "codepipeline.amazonaws.com"
        ]
      },
      "Action": "sts:AssumeRole"
    }
  ]
}
EOF
  tags = {
    Name = var.name
  }
  lifecycle {
    create_before_destroy = true
  }
}
```

---

IAM Role

#### ECS-task-excecution-Role

trust: ecs-tasks
module.ecs_role.aws_iam_role.ecs_task_excecution_role[0]

##### 設定

**信頼する相手**
ecs-tasks.amazonaws.com
**マネージドポリシー**
arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy
**最大セッション**
1時間
全項目（8 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Effect**
Allow
**Principal**
**Service**
ecs-tasks.amazonaws.com
**Version**
2012-10-17
**max_session_duration**
3600
**name**
ECS-task-excecution-Role
**path**
/
**tags**
**Name**
ECS-task-excecution-Role

##### つながり

###### 入力（2 件）

- ECS Service Service-demo-client タスク実行ロール 権限の利用
- ECS Service Service-demo-server タスク実行ロール 権限の利用

###### 出力（1 件）

- 定義済みの権限 AmazonECSTaskExecutionRolePolicy 定義済みの権限

###### 関連（3 件）

- iam_role_policy_attachment attachment[0]
- ECS タスク定義 task-definition-demo-client
- ECS タスク定義 task-definition-demo-server

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_role.aws_iam_role.ecs_task_excecution_role[0] Modules/IAM/main.tf:9

```
resource "aws_iam_role" "ecs_task_excecution_role" {
  count              = var.create_ecs_role == true ? 1 : 0
  name               = var.name
  assume_role_policy = <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "",
      "Effect": "Allow",
      "Principal": {
        "Service": "ecs-tasks.amazonaws.com"
      },
      "Action": "sts:AssumeRole"
    }
  ]
}
EOF
  tags = {
    Name = var.name
  }

  lifecycle {
    create_before_destroy = true
  }
}
```

---

IAM Role

#### ECS-task-Role

trust: ecs-tasks
module.ecs_role.aws_iam_role.ecs_task_role[0]

##### 設定

**信頼する相手**
ecs-tasks.amazonaws.com
**マネージドポリシー**
Policy-ECS-task-Role
**最大セッション**
1時間
全項目（8 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Effect**
Allow
**Principal**
**Service**
ecs-tasks.amazonaws.com
**Version**
2012-10-17
**max_session_duration**
3600
**name**
ECS-task-Role
**path**
/
**tags**
**Name**
ECS-task-Role

##### つながり

###### 入力（2 件）

- ECS Service Service-demo-client タスクロール 権限の利用
- ECS Service Service-demo-server タスクロール 権限の利用

###### 出力（3 件）

- DynamoDB assets-table-demo dynamodb:BatchGetItem/Describe*/GetItem ほか 3 件 許可
- S3 すべての S3 s3:GetObject/ListBucket 全リソース許可
- IAM すべての IAM iam:PassRole 全リソース許可

###### 関連（3 件）

- iam_role_policy_attachment ecs_attachment[0]
- ECS タスク定義 task-definition-demo-client
- ECS タスク定義 task-definition-demo-server

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_role.aws_iam_role.ecs_task_role[0] Modules/IAM/main.tf:36

```
resource "aws_iam_role" "ecs_task_role" {
  count              = var.create_ecs_role == true ? 1 : 0
  name               = var.name_ecs_task_role
  assume_role_policy = <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "",
      "Effect": "Allow",
      "Principal": {
        "Service": "ecs-tasks.amazonaws.com"
      },
      "Action": "sts:AssumeRole"
    }
  ]
}
EOF
  tags = {
    Name = var.name_ecs_task_role
  }

  lifecycle {
    create_before_destroy = true
  }
}
```

---

CodeBuild

#### codebuild-demo-client

module.codebuild_client.aws_codebuild_project.aws_codebuild

##### 問題（1 件）

- ▲ 無制限の権限（codebuild:ListBuilds, codedeploy:CreateDeploymentConfig/CreateDeploymentGroup/GetDeploymentConfig ほか 6 件, ecr:GetAuthorizationToken, ecs:CreateTaskSet/DeleteTaskSet/DeregisterContainerInstance ほか 16 件, iam:PassRole, logs:CreateLogGroup/CreateLogStream/PutLogEvents, s3:GetBucketAcl/GetObject/GetObjectVersion ほか 2 件）（broad-permission）

##### 設定

**artifacts**
**encryption_disabled**
false
**override_artifact_name**
false
**type**
CODEPIPELINE
**badge_enabled**
false
**build_timeout**
10
**description**
Terraform codebuild project
**environment**
**compute_type**
BUILD_GENERAL1_SMALL
**environment_variable**
**1**
**name**
AWS_REGION
**type**
PLAINTEXT
**value**
us-east-1
**2**
**name**
AWS_ACCOUNT_ID
**type**
PLAINTEXT
**value**
123456789012
**3**
**name**
REPO_URL
**type**
PLAINTEXT
**value**
var.ecr_repo_url（未確定）
**4**
**name**
IMAGE_TAG
**type**
PLAINTEXT
**value**
latest
**5**
**name**
DYNAMODB_TABLE
**type**
PLAINTEXT
**6**
**name**
TASK_DEFINITION_FAMILY
**type**
PLAINTEXT
**value**
task-definition-demo-client
**7**
**name**
CONTAINER_NAME
**type**
PLAINTEXT
**value**
Container-client
**8**
**name**
SERVICE_PORT
**type**
PLAINTEXT
**value**
80
**9**
**name**
FOLDER_PATH
**type**
PLAINTEXT
**value**
./Code/client/.
**10**
**name**
ECS_ROLE
**type**
PLAINTEXT
**value**
ECS-task-excecution-Role
**11**
**name**
ECS_TASK_ROLE
**type**
PLAINTEXT
**value**
null
**12**
**name**
SERVER_ALB_URL
**type**
PLAINTEXT
**value**
var.server_alb_url（未確定）
**image**
aws/codebuild/standard:4.0
**image_pull_credentials_type**
CODEBUILD
**privileged_mode**
true
**type**
LINUX_CONTAINER
**logs_config**
**cloudwatch_logs**
**group_name**
log-group
**status**
ENABLED
**stream_name**
log-stream
**name**
codebuild-demo-client
**project_visibility**
PRIVATE
**queued_timeout**
480
**service_role**
var.iam_role（未確定）
**source**
**buildspec**
./Infrastructure/Templates/buildspec.yml
**type**
CODEPIPELINE

##### つながり

###### 入力（1 件）

- CodePipeline pipeline-demo ステージ 依存

###### 出力（1 件）

- ECR repo-client ecr:PutImage/UploadLayerPart/BatchGetImage ほか 1 件 依存

###### 関連（4 件）

- IAM Role DevOps-Role
- caller_identity id_current_account
- ECS タスク定義 task-definition-demo-client
- iam_policy_document role_policy_devops_role

##### 許可なしの参照（1 件）

- ? alb-demo-ser 通信許可なし

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.codebuild_client.aws_codebuild_project.aws_codebuild Modules/CodeBuild/main.tf:8

```
resource "aws_codebuild_project" "aws_codebuild" {
  name          = var.name
  description   = "Terraform codebuild project"
  build_timeout = "10"
  service_role  = var.iam_role

  artifacts {
    type = "CODEPIPELINE"
  }

  environment {
    compute_type    = "BUILD_GENERAL1_SMALL"
    image           = "aws/codebuild/standard:4.0"
    type            = "LINUX_CONTAINER"
    privileged_mode = true

    environment_variable {
      name  = "AWS_REGION"
      value = var.region
    }

    environment_variable {
      name  = "AWS_ACCOUNT_ID"
      value = var.account_id
    }

    environment_variable {
      name  = "REPO_URL"
      value = var.ecr_repo_url
    }

    environment_variable {
      name  = "IMAGE_TAG"
      value = "latest"
    }

    environment_variable {
      name  = "DYNAMODB_TABLE"
      value = var.dynamodb_table_name
    }

    environment_variable {
      name  = "TASK_DEFINITION_FAMILY"
      value = var.task_definition_family
    }

    environment_variable {
      name  = "CONTAINER_NAME"
      value = var.container_name
    }

    environment_variable {
      name  = "SERVICE_PORT"
      value = var.service_port
    }

    environment_variable {
      name  = "FOLDER_PATH"
      value = var.folder_path
    }

    environment_variable {
      name  = "ECS_ROLE"
      value = var.ecs_role
    }

    environment_variable {
      name  = "ECS_TASK_ROLE"
      value = var.ecs_task_role
    }

    environment_variable {
      name  = "SERVER_ALB_URL"
      value = var.server_alb_url
    }
  }

  logs_config {
    cloudwatch_logs {
      group_name  = "log-group"
      stream_name = "log-stream"
    }
  }

  source {
    type      = "CODEPIPELINE"
    buildspec = var.buildspec_path
  }
}
```

---

CodeBuild

#### codebuild-demo-server

module.codebuild_server.aws_codebuild_project.aws_codebuild

##### 問題（1 件）

- ▲ 無制限の権限（codebuild:ListBuilds, codedeploy:CreateDeploymentConfig/CreateDeploymentGroup/GetDeploymentConfig ほか 6 件, ecr:GetAuthorizationToken, ecs:CreateTaskSet/DeleteTaskSet/DeregisterContainerInstance ほか 16 件, iam:PassRole, logs:CreateLogGroup/CreateLogStream/PutLogEvents, s3:GetBucketAcl/GetObject/GetObjectVersion ほか 2 件）（broad-permission）

##### 設定

**artifacts**
**encryption_disabled**
false
**override_artifact_name**
false
**type**
CODEPIPELINE
**badge_enabled**
false
**build_timeout**
10
**description**
Terraform codebuild project
**environment**
**compute_type**
BUILD_GENERAL1_SMALL
**environment_variable**
**1**
**name**
AWS_REGION
**type**
PLAINTEXT
**value**
us-east-1
**2**
**name**
AWS_ACCOUNT_ID
**type**
PLAINTEXT
**value**
123456789012
**3**
**name**
REPO_URL
**type**
PLAINTEXT
**value**
var.ecr_repo_url（未確定）
**4**
**name**
IMAGE_TAG
**type**
PLAINTEXT
**value**
latest
**5**
**name**
DYNAMODB_TABLE
**type**
PLAINTEXT
**value**
assets-table-demo
**6**
**name**
TASK_DEFINITION_FAMILY
**type**
PLAINTEXT
**value**
task-definition-demo-server
**7**
**name**
CONTAINER_NAME
**type**
PLAINTEXT
**value**
Container-server
**8**
**name**
SERVICE_PORT
**type**
PLAINTEXT
**value**
3001
**9**
**name**
FOLDER_PATH
**type**
PLAINTEXT
**value**
./Code/server/.
**10**
**name**
ECS_ROLE
**type**
PLAINTEXT
**value**
ECS-task-excecution-Role
**11**
**name**
ECS_TASK_ROLE
**type**
PLAINTEXT
**value**
ECS-task-Role
**12**
**name**
SERVER_ALB_URL
**type**
PLAINTEXT
**image**
aws/codebuild/standard:4.0
**image_pull_credentials_type**
CODEBUILD
**privileged_mode**
true
**type**
LINUX_CONTAINER
**logs_config**
**cloudwatch_logs**
**group_name**
log-group
**status**
ENABLED
**stream_name**
log-stream
**name**
codebuild-demo-server
**project_visibility**
PRIVATE
**queued_timeout**
480
**service_role**
var.iam_role（未確定）
**source**
**buildspec**
./Infrastructure/Templates/buildspec.yml
**type**
CODEPIPELINE

##### つながり

###### 入力（1 件）

- CodePipeline pipeline-demo ステージ 依存

###### 出力（1 件）

- ECR repo-server ecr:PutImage/UploadLayerPart/BatchGetImage ほか 1 件 依存

###### 関連（4 件）

- IAM Role DevOps-Role
- caller_identity id_current_account
- ECS タスク定義 task-definition-demo-server
- iam_policy_document role_policy_devops_role

##### 許可なしの参照（1 件）

- ? assets-table-demo 許可なし

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.codebuild_server.aws_codebuild_project.aws_codebuild Modules/CodeBuild/main.tf:8

```
resource "aws_codebuild_project" "aws_codebuild" {
  name          = var.name
  description   = "Terraform codebuild project"
  build_timeout = "10"
  service_role  = var.iam_role

  artifacts {
    type = "CODEPIPELINE"
  }

  environment {
    compute_type    = "BUILD_GENERAL1_SMALL"
    image           = "aws/codebuild/standard:4.0"
    type            = "LINUX_CONTAINER"
    privileged_mode = true

    environment_variable {
      name  = "AWS_REGION"
      value = var.region
    }

    environment_variable {
      name  = "AWS_ACCOUNT_ID"
      value = var.account_id
    }

    environment_variable {
      name  = "REPO_URL"
      value = var.ecr_repo_url
    }

    environment_variable {
      name  = "IMAGE_TAG"
      value = "latest"
    }

    environment_variable {
      name  = "DYNAMODB_TABLE"
      value = var.dynamodb_table_name
    }

    environment_variable {
      name  = "TASK_DEFINITION_FAMILY"
      value = var.task_definition_family
    }

    environment_variable {
      name  = "CONTAINER_NAME"
      value = var.container_name
    }

    environment_variable {
      name  = "SERVICE_PORT"
      value = var.service_port
    }

    environment_variable {
      name  = "FOLDER_PATH"
      value = var.folder_path
    }

    environment_variable {
      name  = "ECS_ROLE"
      value = var.ecs_role
    }

    environment_variable {
      name  = "ECS_TASK_ROLE"
      value = var.ecs_task_role
    }

    environment_variable {
      name  = "SERVER_ALB_URL"
      value = var.server_alb_url
    }
  }

  logs_config {
    cloudwatch_logs {
      group_name  = "log-group"
      stream_name = "log-stream"
    }
  }

  source {
    type      = "CODEPIPELINE"
    buildspec = var.buildspec_path
  }
}
```

---

CodeDeploy

#### Deploy-demo-client

module.codedeploy_client.aws_codedeploy_app.main

##### 設定

**compute_platform**
ECS
**name**
Deploy-demo-client

##### つながり

###### 入力（1 件）

- IAM Role DevOps-Role codedeploy:CreateDeployment/GetApplication/GetApplicationRevision ほか 3 件 許可

###### 関連（2 件）

- codedeploy_deployment_group codedeploy_client
- iam_policy_document role_policy_devops_role

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.codedeploy_client.aws_codedeploy_app.main Modules/CodeDeploy/main.tf:9

```
resource "aws_codedeploy_app" "main" {
  compute_platform = "ECS"
  name             = var.name
}
```

---

CodeDeploy

#### Deploy-demo-server

module.codedeploy_server.aws_codedeploy_app.main

##### 設定

**compute_platform**
ECS
**name**
Deploy-demo-server

##### つながり

###### 入力（1 件）

- IAM Role DevOps-Role codedeploy:CreateDeployment/GetApplication/GetApplicationRevision ほか 3 件 許可

###### 関連（2 件）

- codedeploy_deployment_group codedeploy_server
- iam_policy_document role_policy_devops_role

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.codedeploy_server.aws_codedeploy_app.main Modules/CodeDeploy/main.tf:9

```
resource "aws_codedeploy_app" "main" {
  compute_platform = "ECS"
  name             = var.name
}
```

---

CodePipeline

#### pipeline-demo

module.codepipeline.aws_codepipeline.aws_codepipeline

##### 問題（1 件）

- ▲ 無制限の権限（codebuild:ListBuilds, codedeploy:CreateDeploymentConfig/CreateDeploymentGroup/GetDeploymentConfig ほか 6 件, ecr:GetAuthorizationToken, ecs:CreateTaskSet/DeleteTaskSet/DeregisterContainerInstance ほか 16 件, iam:PassRole, logs:CreateLogGroup/CreateLogStream/PutLogEvents, s3:GetBucketAcl/GetObject/GetObjectVersion ほか 2 件）（broad-permission）

##### 設定

**artifact_store**
**location**
var.s3_bucket（未確定）
**type**
S3
**execution_mode**
SUPERSEDED
**name**
pipeline-demo
**pipeline_type**
V1
**role_arn**
var.pipe_role（未確定）
**stage**
**1**
**action**
**category**
Source
**configuration**
**Branch**
main
**OAuthToken**
(sensitive)
**Owner**
example-org
**PollForSourceChanges**
true
**Repo**
example-app
**name**
Source
**output_artifacts**
SourceArtifact
**owner**
ThirdParty
**provider**
GitHub
**version**
1
**name**
Source
**2**
**action**
**1**
**category**
Build
**configuration**
var.codebuild_project_server（未確定）
**input_artifacts**
SourceArtifact
**name**
Build_server
**output_artifacts**
BuildArtifact_server
**owner**
AWS
**provider**
CodeBuild
**version**
1
**2**
**category**
Build
**configuration**
var.codebuild_project_client（未確定）
**input_artifacts**
SourceArtifact
**name**
Build_client
**output_artifacts**
BuildArtifact_client
**owner**
AWS
**provider**
CodeBuild
**version**
1
**name**
Build
**3**
**action**
**1**
**category**
Deploy
**configuration**
**AppSpecTemplateArtifact**
BuildArtifact_server
**AppSpecTemplatePath**
appspec.yaml
**ApplicationName**
Deploy-demo-server
**DeploymentGroupName**
deployment-group-Deploy-demo-server
**TaskDefinitionTemplateArtifact**
BuildArtifact_server
**TaskDefinitionTemplatePath**
taskdef.json
**input_artifacts**
BuildArtifact_server
**name**
Deploy_server
**owner**
AWS
**provider**
CodeDeployToECS
**version**
1
**2**
**category**
Deploy
**configuration**
**AppSpecTemplateArtifact**
BuildArtifact_client
**AppSpecTemplatePath**
appspec.yaml
**ApplicationName**
Deploy-demo-client
**DeploymentGroupName**
deployment-group-Deploy-demo-client
**TaskDefinitionTemplateArtifact**
BuildArtifact_client
**TaskDefinitionTemplatePath**
taskdef.json
**input_artifacts**
BuildArtifact_client
**name**
Deploy_client
**owner**
AWS
**provider**
CodeDeployToECS
**version**
1
**name**
Deploy

##### つながり

###### 出力（3 件）

- CodeBuild codebuild-demo-server ステージ 依存
- CodeBuild codebuild-demo-client ステージ 依存
- S3 s3_bucket (s3_codepipeline) アーティファクト 依存

###### 関連（3 件）

- IAM Role DevOps-Role
- codedeploy_deployment_group codedeploy_server
- codedeploy_deployment_group codedeploy_client

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.codepipeline.aws_codepipeline.aws_codepipeline Modules/CodePipeline/main.tf:8

```
resource "aws_codepipeline" "aws_codepipeline" {
  name     = var.name
  role_arn = var.pipe_role

  artifact_store {
    location = var.s3_bucket
    type     = "S3"
  }

  stage {
    name = "Source"

    action {
      name             = "Source"
      category         = "Source"
      owner            = "ThirdParty"
      provider         = "GitHub"
      version          = "1"
      output_artifacts = ["SourceArtifact"]

      configuration = "********"
    }
  }

  stage {
    name = "Build"

    action {
      name             = "Build_server"
      category         = "Build"
      owner            = "AWS"
      provider         = "CodeBuild"
      version          = "1"
      input_artifacts  = ["SourceArtifact"]
      output_artifacts = ["BuildArtifact_server"]

      configuration = "********"
    }

    action {
      name             = "Build_client"
      category         = "Build"
      owner            = "AWS"
      provider         = "CodeBuild"
      version          = "1"
      input_artifacts  = ["SourceArtifact"]
      output_artifacts = ["BuildArtifact_client"]
      configuration = "********"
    }
  }

  stage {
    name = "Deploy"

    action {
      name            = "Deploy_server"
      category        = "Deploy"
      owner           = "AWS"
      provider        = "CodeDeployToECS"
      input_artifacts = ["BuildArtifact_server"]
      version         = "1"

      configuration = "********"
    }

    action {
      name            = "Deploy_client"
      category        = "Deploy"
      owner           = "AWS"
      provider        = "CodeDeployToECS"
      input_artifacts = ["BuildArtifact_client"]
      version         = "1"

      configuration = "********"
    }
  }

  lifecycle {
    
    ignore_changes = [stage[0].action[0].configuration]
  }

}
```

---

ECR

#### repo-client

module.ecr_client.aws_ecr_repository.ecr_repository

##### 設定

**image_tag_mutability**
MUTABLE
**name**
repo-client

##### つながり

###### 入力（1 件）

- CodeBuild codebuild-demo-client ecr:PutImage/UploadLayerPart/BatchGetImage ほか 1 件 依存

###### 出力（1 件）

- ECS タスク定義 task-definition-demo-client イメージ 成果物

###### 関連（2 件）

- ECS タスク定義 task-definition-demo-client
- iam_policy_document role_policy_devops_role

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecr_client.aws_ecr_repository.ecr_repository Modules/ECR/main.tf:8

```
resource "aws_ecr_repository" "ecr_repository" {
  name                 = var.name
  image_tag_mutability = "MUTABLE"
}
```

---

ECR

#### repo-server

module.ecr_server.aws_ecr_repository.ecr_repository

##### 設定

**image_tag_mutability**
MUTABLE
**name**
repo-server

##### つながり

###### 入力（1 件）

- CodeBuild codebuild-demo-server ecr:PutImage/UploadLayerPart/BatchGetImage ほか 1 件 依存

###### 出力（1 件）

- ECS タスク定義 task-definition-demo-server イメージ 成果物

###### 関連（2 件）

- ECS タスク定義 task-definition-demo-server
- iam_policy_document role_policy_devops_role

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecr_server.aws_ecr_repository.ecr_repository Modules/ECR/main.tf:8

```
resource "aws_ecr_repository" "ecr_repository" {
  name                 = var.name
  image_tag_mutability = "MUTABLE"
}
```

---

CloudWatch アラーム

#### high-cpu-ecs-service-demo-client

module.ecs_autoscaling_client.aws_cloudwatch_metric_alarm.high-cpu-policy-alarm

##### 設定

**actions_enabled**
true
**alarm_description**
High CPUPolicy Landing Page for ecs service-demo-client
**alarm_name**
high-cpu-ecs-service-demo-client
**comparison_operator**
GreaterThanOrEqualToThreshold
**dimensions**
**ClusterName**
Cluster-demo
**ServiceName**
Service-demo-client
**evaluation_periods**
2
**metric_name**
CPUUtilization
**namespace**
AWS/ECS
**period**
60
**statistic**
Maximum
**threshold**
50
**treat_missing_data**
missing

##### つながり

###### 関連（1 件）

- ecs_cluster Cluster-demo

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_autoscaling_client.aws_cloudwatch_metric_alarm.high-cpu-policy-alarm Modules/ECS/Autoscaling/main.tf:85

```
resource "aws_cloudwatch_metric_alarm" "high-cpu-policy-alarm" {
  alarm_name          = "high-cpu-ecs-service-${var.name}"
  alarm_description   = "High CPUPolicy Landing Page for ecs service-${var.name}"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = "2"
  metric_name         = "CPUUtilization"
  namespace           = "AWS/ECS"
  period              = "60"
  statistic           = "Maximum"
  threshold           = 50

  dimensions = {
    "ServiceName" = "Service-${var.name}",
    "ClusterName" = var.cluster_name
  }

}
```

---

CloudWatch アラーム

#### high-cpu-ecs-service-demo-server

module.ecs_autoscaling_server.aws_cloudwatch_metric_alarm.high-cpu-policy-alarm

##### 設定

**actions_enabled**
true
**alarm_description**
High CPUPolicy Landing Page for ecs service-demo-server
**alarm_name**
high-cpu-ecs-service-demo-server
**comparison_operator**
GreaterThanOrEqualToThreshold
**dimensions**
**ClusterName**
Cluster-demo
**ServiceName**
Service-demo-server
**evaluation_periods**
2
**metric_name**
CPUUtilization
**namespace**
AWS/ECS
**period**
60
**statistic**
Maximum
**threshold**
50
**treat_missing_data**
missing

##### つながり

###### 関連（1 件）

- ecs_cluster Cluster-demo

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_autoscaling_server.aws_cloudwatch_metric_alarm.high-cpu-policy-alarm Modules/ECS/Autoscaling/main.tf:85

```
resource "aws_cloudwatch_metric_alarm" "high-cpu-policy-alarm" {
  alarm_name          = "high-cpu-ecs-service-${var.name}"
  alarm_description   = "High CPUPolicy Landing Page for ecs service-${var.name}"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = "2"
  metric_name         = "CPUUtilization"
  namespace           = "AWS/ECS"
  period              = "60"
  statistic           = "Maximum"
  threshold           = 50

  dimensions = {
    "ServiceName" = "Service-${var.name}",
    "ClusterName" = var.cluster_name
  }

}
```

---

CloudWatch アラーム

#### high-memory-ecs-service-demo-client

module.ecs_autoscaling_client.aws_cloudwatch_metric_alarm.high-memory-policy-alarm

##### 設定

**actions_enabled**
true
**alarm_description**
High Memory for ecs service-demo-client
**alarm_name**
high-memory-ecs-service-demo-client
**comparison_operator**
GreaterThanOrEqualToThreshold
**dimensions**
**ClusterName**
Cluster-demo
**ServiceName**
Service-demo-client
**evaluation_periods**
2
**metric_name**
MemoryUtilization
**namespace**
AWS/ECS
**period**
60
**statistic**
Maximum
**threshold**
50
**treat_missing_data**
missing

##### つながり

###### 関連（1 件）

- ecs_cluster Cluster-demo

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_autoscaling_client.aws_cloudwatch_metric_alarm.high-memory-policy-alarm Modules/ECS/Autoscaling/main.tf:66

```
resource "aws_cloudwatch_metric_alarm" "high-memory-policy-alarm" {
  alarm_name          = "high-memory-ecs-service-${var.name}"
  alarm_description   = "High Memory for ecs service-${var.name}"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = "2"
  metric_name         = "MemoryUtilization"
  namespace           = "AWS/ECS"
  period              = "60"
  statistic           = "Maximum"
  threshold           = 50

  dimensions = {
    "ServiceName" = "Service-${var.name}",
    "ClusterName" = var.cluster_name
  }

}
```

---

CloudWatch アラーム

#### high-memory-ecs-service-demo-server

module.ecs_autoscaling_server.aws_cloudwatch_metric_alarm.high-memory-policy-alarm

##### 設定

**actions_enabled**
true
**alarm_description**
High Memory for ecs service-demo-server
**alarm_name**
high-memory-ecs-service-demo-server
**comparison_operator**
GreaterThanOrEqualToThreshold
**dimensions**
**ClusterName**
Cluster-demo
**ServiceName**
Service-demo-server
**evaluation_periods**
2
**metric_name**
MemoryUtilization
**namespace**
AWS/ECS
**period**
60
**statistic**
Maximum
**threshold**
50
**treat_missing_data**
missing

##### つながり

###### 関連（1 件）

- ecs_cluster Cluster-demo

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_autoscaling_server.aws_cloudwatch_metric_alarm.high-memory-policy-alarm Modules/ECS/Autoscaling/main.tf:66

```
resource "aws_cloudwatch_metric_alarm" "high-memory-policy-alarm" {
  alarm_name          = "high-memory-ecs-service-${var.name}"
  alarm_description   = "High Memory for ecs service-${var.name}"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = "2"
  metric_name         = "MemoryUtilization"
  namespace           = "AWS/ECS"
  period              = "60"
  statistic           = "Maximum"
  threshold           = 50

  dimensions = {
    "ServiceName" = "Service-${var.name}",
    "ClusterName" = var.cluster_name
  }

}
```
