# ecs-fullstack/Infrastructure の索引

| 種類 | 名前 | VPC・サブネット | 問題 |
| --- | --- | --- | --- |
| ALB | alb-demo-cli | vpc_demo / インターネット |  |
| ALB | alb-demo-ser | vpc_demo / インターネット |  |
| SNS | sns-demo | VPC外 |  |
| ECS Service | Service-demo-client | vpc_demo / NAT | ▲ 1 |
| ECS Service | Service-demo-server | vpc_demo / NAT | ▲ 1 |
| ECS タスク定義 | task-definition-demo-client | VPC外 |  |
| ECS タスク定義 | task-definition-demo-server | VPC外 |  |
| DynamoDB | assets-table-demo | VPC外 |  |
| S3 | s3_bucket (s3_assets) | VPC外 |  |
| S3 | s3_bucket (s3_codepipeline) | VPC外 |  |
| Internet Gateway | igw_demo | vpc_demo |  |
| NAT Gateway | nat_demo | vpc_demo / インターネット |  |
| VPC | vpc_demo | vpc_demo |  |
| IAM Role | CodeDeploy-Role | VPC外 |  |
| IAM Role | DevOps-Role | VPC外 |  |
| IAM Role | ECS-task-excecution-Role | VPC外 |  |
| IAM Role | ECS-task-Role | VPC外 |  |
| CodeBuild | codebuild-demo-client | VPC外 | ▲ 1 |
| CodeBuild | codebuild-demo-server | VPC外 | ▲ 1 |
| CodeDeploy | Deploy-demo-client | VPC外 |  |
| CodeDeploy | Deploy-demo-server | VPC外 |  |
| CodePipeline | pipeline-demo | VPC外 | ▲ 1 |
| ECR | repo-client | VPC外 |  |
| ECR | repo-server | VPC外 |  |
| CloudWatch アラーム | high-cpu-ecs-service-demo-client | VPC外 |  |
| CloudWatch アラーム | high-cpu-ecs-service-demo-server | VPC外 |  |
| CloudWatch アラーム | high-memory-ecs-service-demo-client | VPC外 |  |
| CloudWatch アラーム | high-memory-ecs-service-demo-server | VPC外 |  |
