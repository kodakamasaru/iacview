# ecs-fargate/examples/fargate の索引

| 種類 | 名前 | VPC・サブネット | 問題 |
| --- | --- | --- | --- |
| ALB | fargate | fargate / インターネット |  |
| ECS Service | fargate | fargate / NAT | ▲ 1 |
| ECS タスク定義 | fargate | VPC外 |  |
| ECS タスク定義 | fargate-standalone | VPC外 | ▲ 1 |
| Internet Gateway | fargate | fargate |  |
| NAT Gateway | fargate | fargate / インターネット |  |
| VPC | fargate | fargate |  |
| IAM Role | fargate (ecs_service / infrastructure_iam_role) | VPC外 |  |
| IAM Role | fargate (ecs_service / task_exec) | VPC外 |  |
| IAM Role | fargate (ecs_service / tasks) | VPC外 |  |
| IAM Role | fargate (ecs_task_definition / task_exec) | VPC外 |  |
| IAM Role | fargate (ecs_task_definition / tasks) | VPC外 |  |
