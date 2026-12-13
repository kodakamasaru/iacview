# ecs-blueprints-queue/terraform/fargate-examples/queue-processing の権限の表

## 操作者で見る

CodePipeline

#### pipeline-ecsdemo-queue-proc

▲ 1
ロール
codepipeline_ci_cd[0]
ポリシー
codepipeline_ci_cd[0]

| 操作対象 | 許可内容 |
| --- | --- |
| codepipeline_s3_bucket[0] S3 | 書き込み 読み取り 条件付きの拒否 s3:* codepipeline_s3_bucket[0] |
| すべての CodeBuild | 実行 読み取り |
| すべての CodeDeploy | 書き込み 実行 読み取り |
| すべての ECS | 書き込み 実行 読み取り |
| すべての IAM | 権限変更 |
| すべてのリソース | ログ出力 |

操作者

#### すべての CodePipeline

ロール
codepipeline_ci_cd[0]
ポリシー
codepipeline_ci_cd[0]

| 操作対象 | 許可内容 |
| --- | --- |
| codepipeline_s3_bucket[0] S3 | 書き込み 読み取り 条件付きの拒否 s3:* codepipeline_s3_bucket[0] |
| すべての CodeBuild | 実行 読み取り |
| すべての CodeDeploy | 書き込み 実行 読み取り |
| すべての ECS | 書き込み 実行 読み取り |
| すべての IAM | 権限変更 |
| すべてのリソース | ログ出力 |

CodeBuild

#### codebuild-ecsdemo-queue-proc

▲ 1
ロール
codebuild_ci[0]
ポリシー
codebuild_ci[0]

| 操作対象 | 許可内容 |
| --- | --- |
| codepipeline_s3_bucket[0] S3 | 書き込み 読み取り 条件付きの拒否 s3:* codepipeline_s3_bucket[0] |
| ecsdemo-queue-proc ECR | 書き込み 読み取り |
| すべての ECS | 書き込み 読み取り |
| すべての IAM | 権限変更 |
| すべてのリソース | イメージ取得 ログ出力 |

操作者

#### すべての codestar-notifications

ポリシー
ecsdemo-queue-proc

| 操作対象 | 許可内容 |
| --- | --- |
| ecsdemo-queue-proc SNS | 書き込み |

ECS Service

#### ecsdemo-queue-proc

▲ 1

| 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| PIPELINE_ECS_CLUSTER SSM パラメータ PIPELINE_ENABLED SSM パラメータ PIPELINE_ECS_MAX_TASKS SSM パラメータ PIPELINE_ECS_TASK_CONTAINER SSM パラメータ PIPELINE_ECS_TASK_DEFINITION SSM パラメータ PIPELINE_ECS_TASK_SECURITYGROUP SSM パラメータ PIPELINE_ECS_TASK_SUBNET SSM パラメータ PIPELINE_S3_DEST_BUCKET SSM パラメータ PIPELINE_S3_DEST_PREFIX SSM パラメータ PIPELINE_UNPROCESSED_SQS_URL SSM パラメータ | task_exec[0] | 読み取り | task_exec[0] |
| ecsdemo-queue-proc-processing-queue SQS | tasks[0] | 書き込み 読み取り 不明 | ecsdemo-queue-proc-queue |
| source_s3_bucket[0] S3 | tasks[0] | 書き込み 読み取り 条件付きの拒否 s3:* source_s3_bucket[0] | ecsdemo-queue-proc-queue |
| destination_s3_bucket[0] S3 | tasks[0] | 書き込み 読み取り 条件付きの拒否 s3:* destination_s3_bucket[0] | ecsdemo-queue-proc-queue |
| PIPELINE_ECS_CLUSTER SSM パラメータ PIPELINE_ENABLED SSM パラメータ PIPELINE_ECS_MAX_TASKS SSM パラメータ PIPELINE_ECS_TASK_CONTAINER SSM パラメータ PIPELINE_ECS_TASK_DEFINITION SSM パラメータ PIPELINE_ECS_TASK_SECURITYGROUP SSM パラメータ PIPELINE_ECS_TASK_SUBNET SSM パラメータ PIPELINE_S3_DEST_BUCKET SSM パラメータ PIPELINE_S3_DEST_PREFIX SSM パラメータ PIPELINE_UNPROCESSED_SQS_URL SSM パラメータ | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| すべての ECR | task_exec[0] | 読み取り | task_exec[0] |
| すべての Systems Manager の接続 | tasks[0] | 書き込み 不明 | tasks[0] |
| arn:aws:secretsmanager:*:*:secret:* | task_exec[0] | 読み取り | task_exec[0] |
| arn:aws:ssm:us-west-2:123456789012:parameter | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| すべてのリソース | task_exec[0] | ログ出力 イメージ取得 | task_exec[0] |

EventBridge Rule

#### ECSTaskTriggerScheduler

ポリシー
current_version_triggers[PollSSMScale] unqualified_alias_triggers[PollSSMScale]

| 操作対象 | 許可内容 |
| --- | --- |
| lambda_function[0] Lambda | 実行 |

Lambda

#### lambda_function[0]

▲ 1
ロール
lambda[0]

| 操作対象 | 許可内容 | ポリシー |
| --- | --- | --- |
| ecsdemo-queue-proc-processing-queue SQS | 読み取り | additional_json[0] |
| PIPELINE_ECS_CLUSTER SSM パラメータ PIPELINE_ENABLED SSM パラメータ PIPELINE_ECS_MAX_TASKS SSM パラメータ PIPELINE_ECS_TASK_CONTAINER SSM パラメータ PIPELINE_ECS_TASK_DEFINITION SSM パラメータ PIPELINE_ECS_TASK_SECURITYGROUP SSM パラメータ PIPELINE_ECS_TASK_SUBNET SSM パラメータ PIPELINE_S3_DEST_BUCKET SSM パラメータ PIPELINE_S3_DEST_PREFIX SSM パラメータ PIPELINE_UNPROCESSED_SQS_URL SSM パラメータ | 読み取り | additional_json[0] |
| すべての IAM | 権限変更 | additional_json[0] |
| すべての ECS | 書き込み 実行 読み取り | additional_json[0] |
| arn:aws:ssm:us-west-2:123456789012:parameter | 読み取り | additional_json[0] |
| module.lambda_function.aws_cloudwatch_log_group.lambda[0] | 書き込み | logs[0] |
| すべてのリソース | ログ出力 | logs[0] |

操作者

#### すべての S3

ポリシー
sqs[0]

| 操作対象 | 許可内容 |
| --- | --- |
| ecsdemo-queue-proc-processing-queue SQS | 書き込み |

## 操作対象で見る

SSM パラメータ

#### PIPELINE_ECS_CLUSTER

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | task_exec[0] | 読み取り | task_exec[0] |
| ecsdemo-queue-proc ECS Service | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |

SSM パラメータ

#### PIPELINE_ECS_MAX_TASKS

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | task_exec[0] | 読み取り | task_exec[0] |
| ecsdemo-queue-proc ECS Service | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |

SSM パラメータ

#### PIPELINE_ECS_TASK_CONTAINER

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | task_exec[0] | 読み取り | task_exec[0] |
| ecsdemo-queue-proc ECS Service | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |

SSM パラメータ

#### PIPELINE_ECS_TASK_DEFINITION

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | task_exec[0] | 読み取り | task_exec[0] |
| ecsdemo-queue-proc ECS Service | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |

SSM パラメータ

#### PIPELINE_ECS_TASK_SECURITYGROUP

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | task_exec[0] | 読み取り | task_exec[0] |
| ecsdemo-queue-proc ECS Service | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |

SSM パラメータ

#### PIPELINE_ECS_TASK_SUBNET

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | task_exec[0] | 読み取り | task_exec[0] |
| ecsdemo-queue-proc ECS Service | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |

SSM パラメータ

#### PIPELINE_ENABLED

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | task_exec[0] | 読み取り | task_exec[0] |
| ecsdemo-queue-proc ECS Service | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |

SSM パラメータ

#### PIPELINE_S3_DEST_BUCKET

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | task_exec[0] | 読み取り | task_exec[0] |
| ecsdemo-queue-proc ECS Service | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |

SSM パラメータ

#### PIPELINE_S3_DEST_PREFIX

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | task_exec[0] | 読み取り | task_exec[0] |
| ecsdemo-queue-proc ECS Service | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |

SSM パラメータ

#### PIPELINE_UNPROCESSED_SQS_URL

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | task_exec[0] | 読み取り | task_exec[0] |
| ecsdemo-queue-proc ECS Service | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |

IAM Role

#### codebuild_ci[0]

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-ecsdemo-queue-proc CodeBuild | すべての IAM | codebuild_ci[0] | 権限変更 | codebuild_ci[0] |
| pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline | すべての IAM | codepipeline_ci_cd[0] | 権限変更 | codepipeline_ci_cd[0] |
| lambda_function[0] Lambda | すべての IAM | lambda[0] | 権限変更 | additional_json[0] |

IAM Role

#### codepipeline_ci_cd[0]

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-ecsdemo-queue-proc CodeBuild | すべての IAM | codebuild_ci[0] | 権限変更 | codebuild_ci[0] |
| pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline | すべての IAM | codepipeline_ci_cd[0] | 権限変更 | codepipeline_ci_cd[0] |
| lambda_function[0] Lambda | すべての IAM | lambda[0] | 権限変更 | additional_json[0] |

IAM Role

#### lambda[0]

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-ecsdemo-queue-proc CodeBuild | すべての IAM | codebuild_ci[0] | 権限変更 | codebuild_ci[0] |
| pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline | すべての IAM | codepipeline_ci_cd[0] | 権限変更 | codepipeline_ci_cd[0] |
| lambda_function[0] Lambda | すべての IAM | lambda[0] | 権限変更 | additional_json[0] |

IAM Role

#### task_exec[0]

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-ecsdemo-queue-proc CodeBuild | すべての IAM | codebuild_ci[0] | 権限変更 | codebuild_ci[0] |
| pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline | すべての IAM | codepipeline_ci_cd[0] | 権限変更 | codepipeline_ci_cd[0] |
| lambda_function[0] Lambda | すべての IAM | lambda[0] | 権限変更 | additional_json[0] |

IAM Role

#### tasks[0]

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-ecsdemo-queue-proc CodeBuild | すべての IAM | codebuild_ci[0] | 権限変更 | codebuild_ci[0] |
| pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline | すべての IAM | codepipeline_ci_cd[0] | 権限変更 | codepipeline_ci_cd[0] |
| lambda_function[0] Lambda | すべての IAM | lambda[0] | 権限変更 | additional_json[0] |

S3

#### codepipeline_s3_bucket[0]

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| codebuild-ecsdemo-queue-proc CodeBuild | codebuild_ci[0] | 書き込み 読み取り 条件付きの拒否 s3:* codepipeline_s3_bucket[0] | codebuild_ci[0] |
| pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline | codepipeline_ci_cd[0] | 書き込み 読み取り 条件付きの拒否 s3:* codepipeline_s3_bucket[0] | codepipeline_ci_cd[0] |

S3

#### destination_s3_bucket[0]

操作者
ecsdemo-queue-proc ECS Service
ロール
tasks[0]
ポリシー
ecsdemo-queue-proc-queue

| 許可内容 |
| --- |
| 書き込み 読み取り 条件付きの拒否 s3:* destination_s3_bucket[0] |

S3

#### source_s3_bucket[0]

操作者
ecsdemo-queue-proc ECS Service
ロール
tasks[0]
ポリシー
ecsdemo-queue-proc-queue

| 許可内容 |
| --- |
| 書き込み 読み取り 条件付きの拒否 s3:* source_s3_bucket[0] |

操作対象

#### arn:aws:secretsmanager:*:*:secret:*

操作者
ecsdemo-queue-proc ECS Service
ロール
task_exec[0]
ポリシー
task_exec[0]

| 許可内容 |
| --- |
| 読み取り |

操作対象

#### arn:aws:ssm:us-west-2:123456789012:parameter

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | tasks[0] | 読み取り | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |

操作対象

#### module.lambda_function.aws_cloudwatch_log_group.lambda[0]

操作者
lambda_function[0] Lambda
ロール
lambda[0]
ポリシー
logs[0]

| 許可内容 |
| --- |
| 書き込み |

CodeBuild

#### codebuild-ecsdemo-queue-proc

▲ 1
操作者
pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline
ロール
codepipeline_ci_cd[0]
ポリシー
codepipeline_ci_cd[0]

| 操作対象 | 許可内容 |
| --- | --- |
| すべての CodeBuild | 実行 読み取り |

CodeBuild

#### すべての CodeBuild

操作者
pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline
ロール
codepipeline_ci_cd[0]
ポリシー
codepipeline_ci_cd[0]

| 許可内容 |
| --- |
| 実行 読み取り |

ECR

#### ecsdemo-queue-proc

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-ecsdemo-queue-proc CodeBuild | ecsdemo-queue-proc ECR | codebuild_ci[0] | 書き込み 読み取り | codebuild_ci[0] |
| ecsdemo-queue-proc ECS Service | すべての ECR | task_exec[0] | 読み取り | task_exec[0] |

ECR

#### すべての ECR

操作者
ecsdemo-queue-proc ECS Service
ロール
task_exec[0]
ポリシー
task_exec[0]

| 許可内容 |
| --- |
| 読み取り |

CodeDeploy

#### すべての CodeDeploy

操作者
pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline
ロール
codepipeline_ci_cd[0]
ポリシー
codepipeline_ci_cd[0]

| 許可内容 |
| --- |
| 書き込み 実行 読み取り |

ECS

#### すべての ECS

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| codebuild-ecsdemo-queue-proc CodeBuild | codebuild_ci[0] | 書き込み 読み取り | codebuild_ci[0] |
| pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline | codepipeline_ci_cd[0] | 書き込み 実行 読み取り | codepipeline_ci_cd[0] |
| lambda_function[0] Lambda | lambda[0] | 書き込み 実行 読み取り | additional_json[0] |

ECS Service

#### ecsdemo-queue-proc

▲ 1

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-ecsdemo-queue-proc CodeBuild | すべての ECS | codebuild_ci[0] | 書き込み 読み取り | codebuild_ci[0] |
| pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline | すべての ECS | codepipeline_ci_cd[0] | 書き込み 実行 読み取り | codepipeline_ci_cd[0] |
| lambda_function[0] Lambda | すべての ECS | lambda[0] | 書き込み 実行 読み取り | additional_json[0] |

ECS タスク定義

#### ecsdemo-queue-proc

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-ecsdemo-queue-proc CodeBuild | すべての ECS | codebuild_ci[0] | 書き込み 読み取り | codebuild_ci[0] |
| pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline | すべての ECS | codepipeline_ci_cd[0] | 書き込み 実行 読み取り | codepipeline_ci_cd[0] |
| lambda_function[0] Lambda | すべての ECS | lambda[0] | 書き込み 実行 読み取り | additional_json[0] |

IAM

#### すべての IAM

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| codebuild-ecsdemo-queue-proc CodeBuild | codebuild_ci[0] | 権限変更 | codebuild_ci[0] |
| pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline | codepipeline_ci_cd[0] | 権限変更 | codepipeline_ci_cd[0] |
| lambda_function[0] Lambda | lambda[0] | 権限変更 | additional_json[0] |

Lambda

#### lambda_function[0]

▲ 1
操作者
ECSTaskTriggerScheduler EventBridge Rule
ポリシー
current_version_triggers[PollSSMScale] unqualified_alias_triggers[PollSSMScale]

| 許可内容 |
| --- |
| 実行 |

SNS

#### ecsdemo-queue-proc

操作者
すべての codestar-notifications codestar-notifications
ポリシー
ecsdemo-queue-proc

| 許可内容 |
| --- |
| 書き込み |

SQS

#### ecsdemo-queue-proc-processing-queue

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| ecsdemo-queue-proc ECS Service | tasks[0] | 書き込み 読み取り 不明 | ecsdemo-queue-proc-queue |
| lambda_function[0] Lambda | lambda[0] | 読み取り | additional_json[0] |
| すべての S3 S3 |  | 書き込み | sqs[0] |

Systems Manager の接続

#### すべての Systems Manager の接続

操作者
ecsdemo-queue-proc ECS Service
ロール
tasks[0]
ポリシー
tasks[0]

| 許可内容 |
| --- |
| 書き込み 不明 |

## ロールで見る

IAM Role

#### codebuild_ci[0]

操作者
codebuild-ecsdemo-queue-proc CodeBuild
ポリシー
codebuild_ci[0]

| 操作対象 | 許可内容 |
| --- | --- |
| codepipeline_s3_bucket[0] S3 | 書き込み 読み取り 条件付きの拒否 s3:* codepipeline_s3_bucket[0] |
| ecsdemo-queue-proc ECR | 書き込み 読み取り |
| すべての ECS | 書き込み 読み取り |
| すべての IAM | 権限変更 |
| すべてのリソース | イメージ取得 ログ出力 |

IAM Role

#### codepipeline_ci_cd[0]

操作者
pipeline-ecsdemo-queue-proc CodePipeline すべての CodePipeline CodePipeline
ポリシー
codepipeline_ci_cd[0]

| 操作対象 | 許可内容 |
| --- | --- |
| codepipeline_s3_bucket[0] S3 | 書き込み 読み取り 条件付きの拒否 s3:* codepipeline_s3_bucket[0] |
| すべての CodeBuild | 実行 読み取り |
| すべての CodeDeploy | 書き込み 実行 読み取り |
| すべての ECS | 書き込み 実行 読み取り |
| すべての IAM | 権限変更 |
| すべてのリソース | ログ出力 |

IAM Role

#### lambda[0]

操作者
lambda_function[0] Lambda

| 操作対象 | 許可内容 | ポリシー |
| --- | --- | --- |
| ecsdemo-queue-proc-processing-queue SQS | 読み取り | additional_json[0] |
| PIPELINE_ECS_CLUSTER SSM パラメータ PIPELINE_ENABLED SSM パラメータ PIPELINE_ECS_MAX_TASKS SSM パラメータ PIPELINE_ECS_TASK_CONTAINER SSM パラメータ PIPELINE_ECS_TASK_DEFINITION SSM パラメータ PIPELINE_ECS_TASK_SECURITYGROUP SSM パラメータ PIPELINE_ECS_TASK_SUBNET SSM パラメータ PIPELINE_S3_DEST_BUCKET SSM パラメータ PIPELINE_S3_DEST_PREFIX SSM パラメータ PIPELINE_UNPROCESSED_SQS_URL SSM パラメータ | 読み取り | additional_json[0] |
| すべての IAM | 権限変更 | additional_json[0] |
| すべての ECS | 書き込み 実行 読み取り | additional_json[0] |
| arn:aws:ssm:us-west-2:123456789012:parameter | 読み取り | additional_json[0] |
| module.lambda_function.aws_cloudwatch_log_group.lambda[0] | 書き込み | logs[0] |
| すべてのリソース | ログ出力 | logs[0] |

IAM Role

#### task_exec[0]

操作者
ecsdemo-queue-proc ECS Service
ポリシー
task_exec[0]

| 操作対象 | 許可内容 |
| --- | --- |
| PIPELINE_ECS_CLUSTER SSM パラメータ PIPELINE_ENABLED SSM パラメータ PIPELINE_ECS_MAX_TASKS SSM パラメータ PIPELINE_ECS_TASK_CONTAINER SSM パラメータ PIPELINE_ECS_TASK_DEFINITION SSM パラメータ PIPELINE_ECS_TASK_SECURITYGROUP SSM パラメータ PIPELINE_ECS_TASK_SUBNET SSM パラメータ PIPELINE_S3_DEST_BUCKET SSM パラメータ PIPELINE_S3_DEST_PREFIX SSM パラメータ PIPELINE_UNPROCESSED_SQS_URL SSM パラメータ | 読み取り |
| すべての ECR | 読み取り |
| arn:aws:secretsmanager:*:*:secret:* | 読み取り |
| すべてのリソース | ログ出力 イメージ取得 |

IAM Role

#### tasks[0]

操作者
ecsdemo-queue-proc ECS Service

| 操作対象 | 許可内容 | ポリシー |
| --- | --- | --- |
| ecsdemo-queue-proc-processing-queue SQS | 書き込み 読み取り 不明 | ecsdemo-queue-proc-queue |
| source_s3_bucket[0] S3 | 書き込み 読み取り 条件付きの拒否 s3:* source_s3_bucket[0] | ecsdemo-queue-proc-queue |
| destination_s3_bucket[0] S3 | 書き込み 読み取り 条件付きの拒否 s3:* destination_s3_bucket[0] | ecsdemo-queue-proc-queue |
| PIPELINE_ECS_CLUSTER SSM パラメータ PIPELINE_ENABLED SSM パラメータ PIPELINE_ECS_MAX_TASKS SSM パラメータ PIPELINE_ECS_TASK_CONTAINER SSM パラメータ PIPELINE_ECS_TASK_DEFINITION SSM パラメータ PIPELINE_ECS_TASK_SECURITYGROUP SSM パラメータ PIPELINE_ECS_TASK_SUBNET SSM パラメータ PIPELINE_S3_DEST_BUCKET SSM パラメータ PIPELINE_S3_DEST_PREFIX SSM パラメータ PIPELINE_UNPROCESSED_SQS_URL SSM パラメータ | 読み取り | ecsdemo-queue-proc-queue |
| すべての Systems Manager の接続 | 書き込み 不明 | tasks[0] |
| arn:aws:ssm:us-west-2:123456789012:parameter | 読み取り | ecsdemo-queue-proc-queue |
