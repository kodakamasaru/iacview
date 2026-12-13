# ecs-blueprints-queue/terraform/fargate-examples/queue-processing の索引

| 種類 | 名前 | VPC・サブネット | 問題 |
| --- | --- | --- | --- |
| EventBridge Rule | ECSTaskTriggerScheduler | VPC外 |  |
| SNS | ecsdemo-queue-proc | VPC外 |  |
| SQS | ecsdemo-queue-proc-processing-queue | VPC外 |  |
| ECS Service | ecsdemo-queue-proc | VPC外 | ▲ 1 |
| ECS タスク定義 | ecsdemo-queue-proc | VPC外 |  |
| Lambda | lambda_function[0] | VPC外 | ▲ 1 |
| S3 | codepipeline_s3_bucket[0] | VPC外 |  |
| S3 | destination_s3_bucket[0] | VPC外 |  |
| S3 | source_s3_bucket[0] | VPC外 |  |
| IAM Role | codebuild_ci[0] | VPC外 |  |
| IAM Role | codepipeline_ci_cd[0] | VPC外 |  |
| IAM Role | lambda[0] | VPC外 |  |
| IAM Role | task_exec[0] | VPC外 |  |
| IAM Role | tasks[0] | VPC外 |  |
| CodeBuild | codebuild-ecsdemo-queue-proc | VPC外 | ▲ 1 |
| CodePipeline | pipeline-ecsdemo-queue-proc | VPC外 | ▲ 1 |
| ECR | ecsdemo-queue-proc | VPC外 |  |
| SSM パラメータ | PIPELINE_ECS_CLUSTER | VPC外 |  |
| SSM パラメータ | PIPELINE_ECS_MAX_TASKS | VPC外 |  |
| SSM パラメータ | PIPELINE_ECS_TASK_CONTAINER | VPC外 |  |
| SSM パラメータ | PIPELINE_ECS_TASK_DEFINITION | VPC外 |  |
| SSM パラメータ | PIPELINE_ECS_TASK_SECURITYGROUP | VPC外 |  |
| SSM パラメータ | PIPELINE_ECS_TASK_SUBNET | VPC外 |  |
| SSM パラメータ | PIPELINE_ENABLED | VPC外 |  |
| SSM パラメータ | PIPELINE_S3_DEST_BUCKET | VPC外 |  |
| SSM パラメータ | PIPELINE_S3_DEST_PREFIX | VPC外 |  |
| SSM パラメータ | PIPELINE_UNPROCESSED_SQS_URL | VPC外 |  |
