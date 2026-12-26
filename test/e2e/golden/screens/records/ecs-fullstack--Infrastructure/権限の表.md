# ecs-fullstack/Infrastructure の権限の表

## 操作者で見る

CodeBuild

#### codebuild-demo-client

▲ 1
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 操作対象 | 許可内容 |
| --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild | 実行 読み取り |
| Deploy-demo-server CodeDeploy Deploy-demo-client CodeDeploy | 書き込み 読み取り |
| repo-server ECR repo-client ECR | 書き込み 読み取り |
| すべての S3 | 書き込み 読み取り |
| すべての CodeBuild | 読み取り |
| すべての CodeDeploy | 書き込み 実行 読み取り |
| すべての ECS | 書き込み 実行 読み取り |
| すべての IAM | 権限変更 |
| module.codedeploy_server.aws_codedeploy_deployment_group.main | 書き込み 読み取り |
| module.codedeploy_client.aws_codedeploy_deployment_group.main | 書き込み 読み取り |
| すべてのリソース | イメージ取得 ログ出力 |

CodeBuild

#### codebuild-demo-server

▲ 1
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 操作対象 | 許可内容 |
| --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild | 実行 読み取り |
| Deploy-demo-server CodeDeploy Deploy-demo-client CodeDeploy | 書き込み 読み取り |
| repo-server ECR repo-client ECR | 書き込み 読み取り |
| すべての S3 | 書き込み 読み取り |
| すべての CodeBuild | 読み取り |
| すべての CodeDeploy | 書き込み 実行 読み取り |
| すべての ECS | 書き込み 実行 読み取り |
| すべての IAM | 権限変更 |
| module.codedeploy_server.aws_codedeploy_deployment_group.main | 書き込み 読み取り |
| module.codedeploy_client.aws_codedeploy_deployment_group.main | 書き込み 読み取り |
| すべてのリソース | イメージ取得 ログ出力 |

CodePipeline

#### pipeline-demo

▲ 1
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 操作対象 | 許可内容 |
| --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild | 実行 読み取り |
| Deploy-demo-server CodeDeploy Deploy-demo-client CodeDeploy | 書き込み 読み取り |
| repo-server ECR repo-client ECR | 書き込み 読み取り |
| すべての S3 | 書き込み 読み取り |
| すべての CodeBuild | 読み取り |
| すべての CodeDeploy | 書き込み 実行 読み取り |
| すべての ECS | 書き込み 実行 読み取り |
| すべての IAM | 権限変更 |
| module.codedeploy_server.aws_codedeploy_deployment_group.main | 書き込み 読み取り |
| module.codedeploy_client.aws_codedeploy_deployment_group.main | 書き込み 読み取り |
| すべてのリソース | イメージ取得 ログ出力 |

操作者

#### すべての CodePipeline

ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 操作対象 | 許可内容 |
| --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild | 実行 読み取り |
| Deploy-demo-server CodeDeploy Deploy-demo-client CodeDeploy | 書き込み 読み取り |
| repo-server ECR repo-client ECR | 書き込み 読み取り |
| すべての S3 | 書き込み 読み取り |
| すべての CodeBuild | 読み取り |
| すべての CodeDeploy | 書き込み 実行 読み取り |
| すべての ECS | 書き込み 実行 読み取り |
| すべての IAM | 権限変更 |
| module.codedeploy_server.aws_codedeploy_deployment_group.main | 書き込み 読み取り |
| module.codedeploy_client.aws_codedeploy_deployment_group.main | 書き込み 読み取り |
| すべてのリソース | イメージ取得 ログ出力 |

ECS Service

#### Service-demo-client

▲ 1

| 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| 不明 | ECS-task-excecution-Role | イメージ取得 ログ出力 | AmazonECSTaskExecutionRolePolicy |
| assets-table-demo DynamoDB | ECS-task-Role | 読み取り | Policy-ECS-task-Role |
| すべての S3 | ECS-task-Role | 読み取り | Policy-ECS-task-Role |
| すべての IAM | ECS-task-Role | 権限変更 | Policy-ECS-task-Role |

ECS Service

#### Service-demo-server

▲ 1

| 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| 不明 | ECS-task-excecution-Role | イメージ取得 ログ出力 | AmazonECSTaskExecutionRolePolicy |
| assets-table-demo DynamoDB | ECS-task-Role | 読み取り | Policy-ECS-task-Role |
| すべての S3 | ECS-task-Role | 読み取り | Policy-ECS-task-Role |
| すべての IAM | ECS-task-Role | 権限変更 | Policy-ECS-task-Role |

操作者

#### すべての CodeDeploy

| 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| 不明 | CodeDeploy-Role | ECS へのデプロイ | AWSCodeDeployRoleForECS |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild | DevOps-Role | 実行 読み取り | Policy-devops-demo |
| Deploy-demo-server CodeDeploy Deploy-demo-client CodeDeploy | DevOps-Role | 書き込み 読み取り | Policy-devops-demo |
| repo-server ECR repo-client ECR | DevOps-Role | 書き込み 読み取り | Policy-devops-demo |
| すべての S3 | DevOps-Role | 書き込み 読み取り | Policy-devops-demo |
| すべての CodeBuild | DevOps-Role | 読み取り | Policy-devops-demo |
| すべての CodeDeploy | DevOps-Role | 書き込み 実行 読み取り | Policy-devops-demo |
| すべての ECS | DevOps-Role | 書き込み 実行 読み取り | Policy-devops-demo |
| すべての IAM | DevOps-Role | 権限変更 | Policy-devops-demo |
| module.codedeploy_server.aws_codedeploy_deployment_group.main | DevOps-Role | 書き込み 読み取り | Policy-devops-demo |
| module.codedeploy_client.aws_codedeploy_deployment_group.main | DevOps-Role | 書き込み 読み取り | Policy-devops-demo |
| すべてのリソース | DevOps-Role | イメージ取得 ログ出力 | Policy-devops-demo |

## 操作対象で見る

IAM Role

#### CodeDeploy-Role

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline | すべての IAM | DevOps-Role | 権限変更 | Policy-devops-demo |
| Service-demo-client ECS Service Service-demo-server ECS Service | すべての IAM | ECS-task-Role | 権限変更 | Policy-ECS-task-Role |

IAM Role

#### DevOps-Role

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline | すべての IAM | DevOps-Role | 権限変更 | Policy-devops-demo |
| Service-demo-client ECS Service Service-demo-server ECS Service | すべての IAM | ECS-task-Role | 権限変更 | Policy-ECS-task-Role |

IAM Role

#### ECS-task-excecution-Role

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline | すべての IAM | DevOps-Role | 権限変更 | Policy-devops-demo |
| Service-demo-client ECS Service Service-demo-server ECS Service | すべての IAM | ECS-task-Role | 権限変更 | Policy-ECS-task-Role |

IAM Role

#### ECS-task-Role

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline | すべての IAM | DevOps-Role | 権限変更 | Policy-devops-demo |
| Service-demo-client ECS Service Service-demo-server ECS Service | すべての IAM | ECS-task-Role | 権限変更 | Policy-ECS-task-Role |

CodeBuild

#### codebuild-demo-client

▲ 1
操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 操作対象 | 許可内容 |
| --- | --- |
| codebuild-demo-client CodeBuild | 実行 読み取り |
| すべての CodeBuild | 読み取り |

CodeBuild

#### codebuild-demo-server

▲ 1
操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 操作対象 | 許可内容 |
| --- | --- |
| codebuild-demo-server CodeBuild | 実行 読み取り |
| すべての CodeBuild | 読み取り |

CodeBuild

#### すべての CodeBuild

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 許可内容 |
| --- |
| 読み取り |

CodeDeploy

#### Deploy-demo-client

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 許可内容 |
| --- |
| 書き込み 読み取り |

CodeDeploy

#### Deploy-demo-server

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 許可内容 |
| --- |
| 書き込み 読み取り |

CodeDeploy

#### すべての CodeDeploy

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 許可内容 |
| --- |
| 書き込み 実行 読み取り |

S3

#### s3_bucket (s3_assets)

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline | すべての S3 | DevOps-Role | 書き込み 読み取り | Policy-devops-demo |
| Service-demo-client ECS Service Service-demo-server ECS Service | すべての S3 | ECS-task-Role | 読み取り | Policy-ECS-task-Role |

S3

#### s3_bucket (s3_codepipeline)

| 操作者 | 操作対象 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline | すべての S3 | DevOps-Role | 書き込み 読み取り | Policy-devops-demo |
| Service-demo-client ECS Service Service-demo-server ECS Service | すべての S3 | ECS-task-Role | 読み取り | Policy-ECS-task-Role |

S3

#### すべての S3

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline | DevOps-Role | 書き込み 読み取り | Policy-devops-demo |
| Service-demo-client ECS Service Service-demo-server ECS Service | ECS-task-Role | 読み取り | Policy-ECS-task-Role |

ECR

#### repo-client

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 許可内容 |
| --- |
| 書き込み 読み取り |

ECR

#### repo-server

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 許可内容 |
| --- |
| 書き込み 読み取り |

ECS Service

#### Service-demo-client

▲ 1
操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 操作対象 | 許可内容 |
| --- | --- |
| すべての ECS | 書き込み 実行 読み取り |

ECS Service

#### Service-demo-server

▲ 1
操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 操作対象 | 許可内容 |
| --- | --- |
| すべての ECS | 書き込み 実行 読み取り |

ECS タスク定義

#### task-definition-demo-client

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 操作対象 | 許可内容 |
| --- | --- |
| すべての ECS | 書き込み 実行 読み取り |

ECS タスク定義

#### task-definition-demo-server

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 操作対象 | 許可内容 |
| --- | --- |
| すべての ECS | 書き込み 実行 読み取り |

操作対象

#### module.codedeploy_client.aws_codedeploy_deployment_group.main

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 許可内容 |
| --- |
| 書き込み 読み取り |

操作対象

#### module.codedeploy_server.aws_codedeploy_deployment_group.main

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 許可内容 |
| --- |
| 書き込み 読み取り |

DynamoDB

#### assets-table-demo

操作者
Service-demo-client ECS Service Service-demo-server ECS Service
ロール
ECS-task-Role
ポリシー
Policy-ECS-task-Role

| 許可内容 |
| --- |
| 読み取り |

ECS

#### すべての ECS

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ロール
DevOps-Role
ポリシー
Policy-devops-demo

| 許可内容 |
| --- |
| 書き込み 実行 読み取り |

IAM

#### すべての IAM

| 操作者 | ロール | 許可内容 | ポリシー |
| --- | --- | --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline | DevOps-Role | 権限変更 | Policy-devops-demo |
| Service-demo-client ECS Service Service-demo-server ECS Service | ECS-task-Role | 権限変更 | Policy-ECS-task-Role |

## ロールで見る

IAM Role

#### CodeDeploy-Role

操作者
すべての CodeDeploy CodeDeploy
ポリシー
AWSCodeDeployRoleForECS

| 操作対象 | 許可内容 |
| --- | --- |
| 不明 | ECS へのデプロイ |

IAM Role

#### DevOps-Role

操作者
codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild pipeline-demo CodePipeline すべての CodeDeploy CodeDeploy すべての CodePipeline CodePipeline
ポリシー
Policy-devops-demo

| 操作対象 | 許可内容 |
| --- | --- |
| codebuild-demo-client CodeBuild codebuild-demo-server CodeBuild | 実行 読み取り |
| Deploy-demo-server CodeDeploy Deploy-demo-client CodeDeploy | 書き込み 読み取り |
| repo-server ECR repo-client ECR | 書き込み 読み取り |
| すべての S3 | 書き込み 読み取り |
| すべての CodeBuild | 読み取り |
| すべての CodeDeploy | 書き込み 実行 読み取り |
| すべての ECS | 書き込み 実行 読み取り |
| すべての IAM | 権限変更 |
| module.codedeploy_server.aws_codedeploy_deployment_group.main | 書き込み 読み取り |
| module.codedeploy_client.aws_codedeploy_deployment_group.main | 書き込み 読み取り |
| すべてのリソース | イメージ取得 ログ出力 |

IAM Role

#### ECS-task-excecution-Role

操作者
Service-demo-client ECS Service Service-demo-server ECS Service
ポリシー
AmazonECSTaskExecutionRolePolicy

| 操作対象 | 許可内容 |
| --- | --- |
| 不明 | イメージ取得 ログ出力 |

IAM Role

#### ECS-task-Role

操作者
Service-demo-client ECS Service Service-demo-server ECS Service
ポリシー
Policy-ECS-task-Role

| 操作対象 | 許可内容 |
| --- | --- |
| assets-table-demo DynamoDB | 読み取り |
| すべての S3 | 読み取り |
| すべての IAM | 権限変更 |
