# ecs-fargate/examples/fargate の権限の表

## 操作者で見る

操作者

#### すべての ECS

ロール
fargate (ecs_service / infrastructure_iam_role)
ポリシー
AmazonECSInfrastructureRolePolicyForLoadBalancers

| 操作対象 | 許可内容 |
| --- | --- |
| 不明 | ロードバランサーの管理 |

ECS Service

#### fargate

▲ 1

| 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| すべての ECR | fargate (ecs_service / task_exec) | 読み取り | ex-fargate |
| すべての Systems Manager の接続 | fargate (ecs_service / tasks) | 書き込み 不明 | ex-fargate |
| すべてのリソース | fargate (ecs_service / task_exec) | ログ出力 イメージ取得 | ex-fargate |

ECS タスク定義

#### fargate-standalone

▲ 1

| 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| すべての ECR | fargate (ecs_task_definition / task_exec) | 読み取り | ex-fargate |
| すべてのリソース | fargate (ecs_task_definition / task_exec) | ログ出力 イメージ取得 | ex-fargate |
| なし | fargate (ecs_task_definition / tasks) | なし |  |

## 操作対象で見る

ECR

#### すべての ECR

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| fargate ECS Service | fargate (ecs_service / task_exec) | 読み取り | ex-fargate |
| fargate-standalone ECS タスク定義 | fargate (ecs_task_definition / task_exec) | 読み取り | ex-fargate |

Systems Manager の接続

#### すべての Systems Manager の接続

操作者
fargate ECS Service
ロール
fargate (ecs_service / tasks)
ポリシー
ex-fargate

| 許可内容 |
| --- |
| 書き込み 不明 |

## ロールで見る

IAM Role

#### fargate (ecs_service / infrastructure_iam_role)

操作者
すべての ECS ECS
ポリシー
AmazonECSInfrastructureRolePolicyForLoadBalancers

| 操作対象 | 許可内容 |
| --- | --- |
| 不明 | ロードバランサーの管理 |

IAM Role

#### fargate (ecs_service / task_exec)

操作者
fargate ECS Service
ポリシー
ex-fargate

| 操作対象 | 許可内容 |
| --- | --- |
| すべての ECR | 読み取り |
| すべてのリソース | ログ出力 イメージ取得 |

IAM Role

#### fargate (ecs_service / tasks)

操作者
fargate ECS Service
ポリシー
ex-fargate

| 操作対象 | 許可内容 |
| --- | --- |
| すべての Systems Manager の接続 | 書き込み 不明 |

IAM Role

#### fargate (ecs_task_definition / task_exec)

操作者
fargate-standalone ECS タスク定義
ポリシー
ex-fargate

| 操作対象 | 許可内容 |
| --- | --- |
| すべての ECR | 読み取り |
| すべてのリソース | ログ出力 イメージ取得 |

IAM Role

#### fargate (ecs_task_definition / tasks)

操作者
fargate-standalone ECS タスク定義

| 操作対象 | 許可内容 |
| --- | --- |
| なし | なし |
