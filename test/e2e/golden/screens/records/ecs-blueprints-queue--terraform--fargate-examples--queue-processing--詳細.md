# ecs-blueprints-queue/terraform/fargate-examples/queue-processing の各リソースの詳細

EventBridge Rule

#### ECSTaskTriggerScheduler

aws_cloudwatch_event_rule.fargate_scaling

##### 設定

**description**
This rule is used for autoscaling ECS with Lambda
**event_bus_name**
default
**name**
ECSTaskTriggerScheduler
**schedule_expression**
rate(2 minutes)
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 出力（1 件）

- Lambda lambda_function[0] rate(2 minutes) 依存 lambda:InvokeFunction 権限

###### 関連（3 件）

- cloudwatch_event_target ecs_fargate_lambda_function
- lambda_permission current_version_triggers[PollSSMScale]
- lambda_permission unqualified_alias_triggers[PollSSMScale]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_cloudwatch_event_rule.fargate_scaling main.tf:93

```
resource "aws_cloudwatch_event_rule" "fargate_scaling" {
  name                = "ECSTaskTriggerScheduler"
  description         = "This rule is used for autoscaling ECS with Lambda"
  schedule_expression = "rate(2 minutes)"

  tags = local.tags
}
```

---

SNS

#### ecsdemo-queue-proc

aws_sns_topic.codestar_notification

##### 設定

**content_based_deduplication**
false
**fifo_topic**
false
**name**
ecsdemo-queue-proc
**policy**
**Statement**
**Action**
sns:Publish
**Effect**
Allow
**Principal**
**Service**
codestar-notifications.amazonaws.com
**Resource**
arn:aws:sns:us-west-2:123456789012:ecsdemo-queue-proc
**Sid**
WriteAccess
**Version**
2012-10-17
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 入力（1 件）

- サービス codestar-notifications.amazonaws.com sns:Publish リソース側の許可

###### 関連（2 件）

- caller_identity current
- codestarnotifications_notification_rule pipeline-ecsdemo-queue-proc_pipeline_execution_status

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_sns_topic.codestar_notification codepipeline.tf:42

```
resource "aws_sns_topic" "codestar_notification" {
  name = local.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "WriteAccess"
        Effect   = "Allow"
        Action   = "sns:Publish"
        Resource = "arn:aws:sns:${local.region}:${data.aws_caller_identity.current.account_id}:${local.name}"
        Principal = {
          Service = "codestar-notifications.amazonaws.com"
        }
      },
    ]
  })

  tags = local.tags
}
```

---

SQS

#### ecsdemo-queue-proc-processing-queue

可視性 30秒 · 保持 4日
module.sqs.aws_sqs_queue.this[0]

##### 設定

**種類**
標準
**可視性タイムアウト**
30秒
**メッセージ保持**
4日
**ロングポーリング**
無効
**暗号化**
SQS マネージド SSE
全項目（15 件）
**content_based_deduplication**
false
**deduplication_scope**
var.deduplication_scope（未確定）
**delay_seconds**
0
**fifo_queue**
false
**fifo_throughput_limit**
var.fifo_throughput_limit（未確定）
**kms_data_key_reuse_period_seconds**
0
**max_message_size**
262144
**message_retention_seconds**
345600
**name**
ecsdemo-queue-proc-processing-queue
**name_prefix**
var.use_name_prefix, local.name（未確定）
**receive_wait_time_seconds**
0
**sqs_managed_sse_enabled**
true
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**visibility_timeout_seconds**
30

##### つながり

###### 入力（3 件）

- S3 source_s3_bucket[0] s3:ObjectCreated:Copy, s3:ObjectCreated:Post, s3:ObjectCreated:Put 依存
- ECS Service ecsdemo-queue-proc sqs:ChangeMessageVisibility/ChangeMessageVisibilityBatch/DeleteMessage ほか 5 件 権限
- Lambda lambda_function[0] sqs:GetQueueAttributes 権限

###### 関連（5 件）

- s3_bucket_notification bucket_notification
- iam_policy_document lambda_role
- iam_policy_document task_queue
- sqs_queue_policy sqs[0]
- iam_policy_document sqs[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.sqs.aws_sqs_queue.this[0] sqs/main.tf:15

```
resource "aws_sqs_queue" "this" {
  count = var.create ? 1 : 0

  content_based_deduplication       = var.content_based_deduplication
  deduplication_scope               = var.deduplication_scope
  delay_seconds                     = var.delay_seconds
  fifo_queue                        = var.fifo_queue
  fifo_throughput_limit             = var.fifo_throughput_limit
  kms_data_key_reuse_period_seconds = var.kms_data_key_reuse_period_seconds
  kms_master_key_id                 = var.kms_master_key_id
  max_message_size                  = var.max_message_size
  message_retention_seconds         = var.message_retention_seconds
  name                              = var.use_name_prefix ? null : (var.fifo_queue ? "${local.name}.fifo" : local.name)
  name_prefix                       = var.use_name_prefix ? "${local.name}-" : null
  receive_wait_time_seconds         = var.receive_wait_time_seconds
  sqs_managed_sse_enabled           = var.kms_master_key_id != null ? null : var.sqs_managed_sse_enabled
  visibility_timeout_seconds        = var.visibility_timeout_seconds

  tags = var.tags
}
```

---

ECS Service

#### ecsdemo-queue-proc

Fargate · 1 vCPU / 2 GB · ×0
module.ecs_service.aws_ecs_service.this[0]

##### 問題（1 件）

- ▲ 無制限の権限（ecr:GetDownloadUrlForLayer/GetAuthorizationToken/BatchGetImage ほか 1 件, logs:PutLogEvents/CreateLogStream, ssmmessages:OpenDataChannel/OpenControlChannel/CreateDataChannel ほか 1 件）（broad-permission）

##### 設定

**起動タイプ**
Fargate
**タスク数**
0
**CPU / メモリ**
1 vCPU / 2 GB（X86_64）
**イメージ**
未確定
**パブリック IP**
無効
**ECS Exec**
有効
**アウトバウンド**
すべての宛先 全ポート / 不明
全項目（17 件）
**availability_zone_rebalancing**
DISABLED
**cluster**
arn:aws:ecs:us-west-2:123456789012:cluster/core-infra
**deployment_maximum_percent**
200
**deployment_minimum_healthy_percent**
66
**desired_count**
0
**enable_ecs_managed_tags**
true
**enable_execute_command**
true
**iam_role**
local.iam_role_arn（未確定）
**launch_type**
FARGATE
**name**
ecsdemo-queue-proc
**network_configuration**
**assign_public_ip**
false
**subnets**
subnet-01acdde2455a8a6c5, subnet-5151088d75b656ba8, subnet-6aad2aae662fecb89
**platform_version**
local.is_fargate, local.is_external_deployment, var.platform_version（未確定）
**scheduling_strategy**
REPLICA
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**task_definition**
local.task_definition（未確定）

##### つながり

###### 入力（1 件）

- Lambda lambda_function[0] ecs:Describe*/DescribeTasks/List* ほか 4 件 権限

###### 出力（3 件）

- SQS ecsdemo-queue-proc-processing-queue sqs:ChangeMessageVisibility/ChangeMessageVisibilityBatch/DeleteMessage ほか 5 件 権限
- S3 source_s3_bucket[0] s3:DeleteObject/GetBucketLocation/GetObject ほか 2 件 権限
- S3 destination_s3_bucket[0] s3:DeleteObject/GetBucketLocation/GetObject ほか 2 件 権限

###### 関連（8 件）

- IAM Role tasks[0]
- IAM Role task_exec[0]
- ecs_cluster core-infra
- ECS タスク定義 ecsdemo-queue-proc
- ECS タスク定義 ecs_service[0]
- security_group ecsdemo-queue-proc
- subnets private
- appautoscaling_target ecs_service[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_service.aws_ecs_service.this[0] ecs_service/modules/service/main.tf:31

```
resource "aws_ecs_service" "this" {
  count = local.create_service && !var.ignore_task_definition_changes ? 1 : 0

  dynamic "alarms" {
    for_each = length(var.alarms) > 0 ? [var.alarms] : []

    content {
      alarm_names = alarms.value.alarm_names
      enable      = try(alarms.value.enable, true)
      rollback    = try(alarms.value.rollback, true)
    }
  }

  dynamic "capacity_provider_strategy" {
    # Set by task set if deployment controller is external
    for_each = { for k, v in var.capacity_provider_strategy : k => v if !local.is_external_deployment }

    content {
      base              = try(capacity_provider_strategy.value.base, null)
      capacity_provider = capacity_provider_strategy.value.capacity_provider
      weight            = try(capacity_provider_strategy.value.weight, null)
    }
  }

  cluster = var.cluster_arn

  dynamic "deployment_circuit_breaker" {
    for_each = length(var.deployment_circuit_breaker) > 0 ? [var.deployment_circuit_breaker] : []

    content {
      enable   = deployment_circuit_breaker.value.enable
      rollback = deployment_circuit_breaker.value.rollback
    }
  }

  dynamic "deployment_controller" {
    for_each = length(var.deployment_controller) > 0 ? [var.deployment_controller] : []

    content {
      type = try(deployment_controller.value.type, null)
    }
  }

  deployment_maximum_percent         = local.is_daemon || local.is_external_deployment ? null : var.deployment_maximum_percent
  deployment_minimum_healthy_percent = local.is_daemon || local.is_external_deployment ? null : var.deployment_minimum_healthy_percent
  desired_count                      = local.is_daemon || local.is_external_deployment ? null : var.desired_count
  enable_ecs_managed_tags            = var.enable_ecs_managed_tags
  enable_execute_command             = var.enable_execute_command
  force_new_deployment               = local.is_external_deployment ? null : var.force_new_deployment
  health_check_grace_period_seconds  = var.health_check_grace_period_seconds
  iam_role                           = local.iam_role_arn
  launch_type                        = local.is_external_deployment || length(var.capacity_provider_strategy) > 0 ? null : var.launch_type

  dynamic "load_balancer" {
    # Set by task set if deployment controller is external
    for_each = { for k, v in var.load_balancer : k => v if !local.is_external_deployment }

    content {
      container_name   = load_balancer.value.container_name
      container_port   = load_balancer.value.container_port
      elb_name         = try(load_balancer.value.elb_name, null)
      target_group_arn = try(load_balancer.value.target_group_arn, null)
    }
  }

  name = var.name

  dynamic "network_configuration" {
    # Set by task set if deployment controller is external
    for_each = var.network_mode == "awsvpc" && !local.is_external_deployment ? [local.network_configuration] : []

    content {
      assign_public_ip = network_configuration.value.assign_public_ip
      security_groups  = network_configuration.value.security_groups
      subnets          = network_configuration.value.subnets
    }
  }

  dynamic "ordered_placement_strategy" {
    for_each = var.ordered_placement_strategy

    content {
      field = try(ordered_placement_strategy.value.field, null)
      type  = ordered_placement_strategy.value.type
    }
  }

  dynamic "placement_constraints" {
    for_each = var.placement_constraints

    content {
      expression = try(placement_constraints.value.expression, null)
      type       = placement_constraints.value.type
    }
  }

  # Set by task set if deployment controller is external
  platform_version    = local.is_fargate && !local.is_external_deployment ? var.platform_version : null
  scheduling_strategy = local.is_fargate ? "REPLICA" : var.scheduling_strategy

  dynamic "service_connect_configuration" {
    for_each = length(var.service_connect_configuration) > 0 ? [var.service_connect_configuration] : []

    content {
      enabled = try(service_connect_configuration.value.enabled, true)

      dynamic "log_configuration" {
        for_each = try([service_connect_configuration.value.log_configuration], [])

        content {
          log_driver = try(log_configuration.value.log_driver, null)
          options    = try(log_configuration.value.options, null)

          dynamic "secret_option" {
            for_each = try(log_configuration.value.secret_option, [])

            content {
              name       = secret_option.value.name
              value_from = secret_option.value.value_from
            }
          }
        }
      }

      namespace = lookup(service_connect_configuration.value, "namespace", null)

      dynamic "service" {
        for_each = try([service_connect_configuration.value.service], [])

        content {

          dynamic "client_alias" {
            for_each = try([service.value.client_alias], [])

            content {
              dns_name = try(client_alias.value.dns_name, null)
              port     = client_alias.value.port
            }
          }

          discovery_name        = try(service.value.discovery_name, null)
          ingress_port_override = try(service.value.ingress_port_override, null)
          port_name             = service.value.port_name
        }
      }
    }
  }

  dynamic "service_registries" {
    # Set by task set if deployment controller is external
    for_each = length(var.service_registries) > 0 ? [{ for k, v in var.service_registries : k => v if !local.is_external_deployment }] : []

    content {
      container_name = try(service_registries.value.container_name, null)
      container_port = try(service_registries.value.container_port, null)
      port           = try(service_registries.value.port, null)
      registry_arn   = service_registries.value.registry_arn
    }
  }

  task_definition       = local.task_definition
  triggers              = var.triggers
  wait_for_steady_state = var.wait_for_steady_state

  propagate_tags = var.propagate_tags
  tags           = merge(var.tags, var.service_tags)

  timeouts {
    create = try(var.timeouts.create, null)
    update = try(var.timeouts.update, null)
    delete = try(var.timeouts.delete, null)
  }

  depends_on = [
    aws_iam_role_policy_attachment.service
  ]

  lifecycle {
    ignore_changes = [
      desired_count, # Always ignored
    ]
  }
}
```

---

ECS タスク定義

#### ecsdemo-queue-proc

module.ecs_service.aws_ecs_task_definition.this[0]

##### 設定

**container_definitions**
module.container_definition（未確定）
**cpu**
1024
**execution_role_arn**
aws_iam_role.task_exec[0].arn, aws_iam_role.task_exec, var.task_exec_iam_role_arn（未確定）
**family**
ecsdemo-queue-proc
**memory**
2048
**network_mode**
awsvpc
**requires_compatibilities**
FARGATE
**runtime_platform**
**cpu_architecture**
X86_64
**operating_system_family**
LINUX
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**task_role_arn**
aws_iam_role.tasks[0].arn, aws_iam_role.tasks, var.tasks_iam_role_arn（未確定）

##### つながり

###### 出力（1 件）

- ECS Service ecsdemo-queue-proc タスク定義 成果物

###### 関連（3 件）

- cloudwatch_log_group /aws/ecs/ecsdemo-queue-proc/ecsdemo-queue-proc
- region us-west-2
- ECS タスク定義 ecs_service[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_service.aws_ecs_task_definition.this[0] ecs_service/modules/service/main.tf:617

```
resource "aws_ecs_task_definition" "this" {
  count = local.create_task_definition ? 1 : 0

  # Convert map of maps to array of maps before JSON encoding
  container_definitions = jsonencode([for k, v in module.container_definition : v.container_definition])
  cpu                   = var.cpu

  dynamic "ephemeral_storage" {
    for_each = length(var.ephemeral_storage) > 0 ? [var.ephemeral_storage] : []

    content {
      size_in_gib = ephemeral_storage.value.size_in_gib
    }
  }

  execution_role_arn = try(aws_iam_role.task_exec[0].arn, var.task_exec_iam_role_arn)
  family             = coalesce(var.family, var.name)

  dynamic "inference_accelerator" {
    for_each = var.inference_accelerator

    content {
      device_name = inference_accelerator.value.device_name
      device_type = inference_accelerator.value.device_type
    }
  }

  ipc_mode     = var.ipc_mode
  memory       = var.memory
  network_mode = var.network_mode
  pid_mode     = var.pid_mode

  dynamic "placement_constraints" {
    for_each = var.task_definition_placement_constraints

    content {
      expression = try(placement_constraints.value.expression, null)
      type       = placement_constraints.value.type
    }
  }

  dynamic "proxy_configuration" {
    for_each = length(var.proxy_configuration) > 0 ? [var.proxy_configuration] : []

    content {
      container_name = proxy_configuration.value.container_name
      properties     = try(proxy_configuration.value.properties, null)
      type           = try(proxy_configuration.value.type, null)
    }
  }

  requires_compatibilities = var.requires_compatibilities

  dynamic "runtime_platform" {
    for_each = length(var.runtime_platform) > 0 ? [var.runtime_platform] : []

    content {
      cpu_architecture        = try(runtime_platform.value.cpu_architecture, null)
      operating_system_family = try(runtime_platform.value.operating_system_family, null)
    }
  }

  skip_destroy  = var.skip_destroy
  task_role_arn = try(aws_iam_role.tasks[0].arn, var.tasks_iam_role_arn)

  dynamic "volume" {
    for_each = var.volume

    content {
      dynamic "docker_volume_configuration" {
        for_each = try([volume.value.docker_volume_configuration], [])

        content {
          autoprovision = try(docker_volume_configuration.value.autoprovision, null)
          driver        = try(docker_volume_configuration.value.driver, null)
          driver_opts   = try(docker_volume_configuration.value.driver_opts, null)
          labels        = try(docker_volume_configuration.value.labels, null)
          scope         = try(docker_volume_configuration.value.scope, null)
        }
      }

      dynamic "efs_volume_configuration" {
        for_each = try([volume.value.efs_volume_configuration], [])

        content {
          dynamic "authorization_config" {
            for_each = try([efs_volume_configuration.value.authorization_config], [])

            content {
              access_point_id = try(authorization_config.value.access_point_id, null)
              iam             = try(authorization_config.value.iam, null)
            }
          }

          file_system_id          = efs_volume_configuration.value.file_system_id
          root_directory          = try(efs_volume_configuration.value.root_directory, null)
          transit_encryption      = try(efs_volume_configuration.value.transit_encryption, null)
          transit_encryption_port = try(efs_volume_configuration.value.transit_encryption_port, null)
        }
      }

      dynamic "fsx_windows_file_server_volume_configuration" {
        for_each = try([volume.value.fsx_windows_file_server_volume_configuration], [])

        content {
          dynamic "authorization_config" {
            for_each = try([fsx_windows_file_server_volume_configuration.value.authorization_config], [])

            content {
              credentials_parameter = authorization_config.value.credentials_parameter
              domain                = authorization_config.value.domain
            }
          }

          file_system_id = fsx_windows_file_server_volume_configuration.value.file_system_id
          root_directory = fsx_windows_file_server_volume_configuration.value.root_directory
        }
      }

      host_path = try(volume.value.host_path, null)
      name      = try(volume.value.name, volume.key)
    }
  }

  tags = merge(var.tags, var.task_tags)

  depends_on = [
    aws_iam_role_policy_attachment.tasks,
    aws_iam_role_policy_attachment.task_exec,
    aws_iam_role_policy_attachment.task_exec_additional,
  ]

  lifecycle {
    create_before_destroy = true
  }
}
```

---

Lambda

#### lambda_function[0]

python3.9 · x86_64 · 128MB / 3秒
module.lambda_function.aws_lambda_function.this[0]

##### 問題（1 件）

- ▲ 無制限の権限（ecs:Describe*/DescribeTasks/List* ほか 4 件, iam:PassRole）（broad-permission）

##### 設定

**ランタイム**
python3.9
**メモリ**
128 MB
**タイムアウト**
3秒
全項目（14 件）
**architectures**
var.architectures（未確定）
**description**
Automatically invoke ECS tasks based on SQS queue size and available tasks
**ephemeral_storage**
**size**
512
**function_name**
var.function_name（未確定）
**handler**
lambda_function.lambda_handler
**memory_size**
128
**package_type**
Zip
**publish**
true
**reserved_concurrent_executions**
-1
**role**
var.create_role, aws_iam_role.lambda[0].arn, aws_iam_role.lambda, var.lambda_role（未確定）
**runtime**
python3.9
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**timeout**
3

##### つながり

###### 入力（1 件）

- EventBridge Rule ECSTaskTriggerScheduler rate(2 minutes) 依存 lambda:InvokeFunction 権限

###### 出力（2 件）

- SQS ecsdemo-queue-proc-processing-queue sqs:GetQueueAttributes 権限
- ECS Service ecsdemo-queue-proc ecs:Describe*/DescribeTasks/List* ほか 4 件 権限

###### 関連（6 件）

- IAM Role lambda[0]
- external archive_prepare
- random_id this
- cloudwatch_event_target ecs_fargate_lambda_function
- lambda_permission current_version_triggers[PollSSMScale]
- lambda_permission unqualified_alias_triggers[PollSSMScale]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.lambda_function.aws_lambda_function.this[0] lambda_function/main.tf:24

```
resource "aws_lambda_function" "this" {
  count = local.create && var.create_function && !var.create_layer ? 1 : 0

  function_name                      = var.function_name
  description                        = var.description
  role                               = var.create_role ? aws_iam_role.lambda[0].arn : var.lambda_role
  handler                            = var.package_type != "Zip" ? null : var.handler
  memory_size                        = var.memory_size
  reserved_concurrent_executions     = var.reserved_concurrent_executions
  runtime                            = var.package_type != "Zip" ? null : var.runtime
  layers                             = var.layers
  timeout                            = var.lambda_at_edge ? min(var.timeout, 30) : var.timeout
  publish                            = (var.lambda_at_edge || var.snap_start) ? true : var.publish
  kms_key_arn                        = var.kms_key_arn
  image_uri                          = var.image_uri
  package_type                       = var.package_type
  architectures                      = var.architectures
  code_signing_config_arn            = var.code_signing_config_arn
  replace_security_groups_on_destroy = var.replace_security_groups_on_destroy
  replacement_security_group_ids     = var.replacement_security_group_ids

  /* ephemeral_storage is not supported in gov-cloud region, so it should be set to `null` */
  dynamic "ephemeral_storage" {
    for_each = var.ephemeral_storage_size == null ? [] : [true]

    content {
      size = var.ephemeral_storage_size
    }
  }

  filename         = local.filename
  source_code_hash = var.ignore_source_code_hash ? null : (local.filename == null ? false : fileexists(local.filename)) && !local.was_missing ? filebase64sha256(local.filename) : null

  s3_bucket         = local.s3_bucket
  s3_key            = local.s3_key
  s3_object_version = local.s3_object_version

  dynamic "image_config" {
    for_each = length(var.image_config_entry_point) > 0 || length(var.image_config_command) > 0 || var.image_config_working_directory != null ? [true] : []
    content {
      entry_point       = var.image_config_entry_point
      command           = var.image_config_command
      working_directory = var.image_config_working_directory
    }
  }

  dynamic "environment" {
    for_each = length(keys(var.environment_variables)) == 0 ? [] : [true]
    content {
      variables = var.environment_variables
    }
  }

  dynamic "dead_letter_config" {
    for_each = var.dead_letter_target_arn == null ? [] : [true]
    content {
      target_arn = var.dead_letter_target_arn
    }
  }

  dynamic "tracing_config" {
    for_each = var.tracing_mode == null ? [] : [true]
    content {
      mode = var.tracing_mode
    }
  }

  dynamic "vpc_config" {
    for_each = var.vpc_subnet_ids != null && var.vpc_security_group_ids != null ? [true] : []
    content {
      security_group_ids = var.vpc_security_group_ids
      subnet_ids         = var.vpc_subnet_ids
    }
  }

  dynamic "file_system_config" {
    for_each = var.file_system_arn != null && var.file_system_local_mount_path != null ? [true] : []
    content {
      local_mount_path = var.file_system_local_mount_path
      arn              = var.file_system_arn
    }
  }

  dynamic "snap_start" {
    for_each = var.snap_start ? [true] : []

    content {
      apply_on = "PublishedVersions"
    }
  }

  dynamic "timeouts" {
    for_each = length(var.timeouts) > 0 ? [true] : []

    content {
      create = try(var.timeouts.create, null)
      update = try(var.timeouts.update, null)
      delete = try(var.timeouts.delete, null)
    }
  }

  tags = merge(var.tags, var.function_tags)

  depends_on = [
    null_resource.archive,
    aws_s3_object.lambda_package,

    # Depending on the log group is necessary to allow Terraform to create the log group before AWS can.
    # When a lambda function is invoked, AWS creates the log group automatically if it doesn't exist yet.
    # Without the dependency, this can result in a race condition if the lambda function is invoked before
    # Terraform can create the log group.
    aws_cloudwatch_log_group.lambda,

    # Before the lambda is created the execution role with all its policies should be ready
    aws_iam_role_policy_attachment.additional_inline,
    aws_iam_role_policy_attachment.additional_json,
    aws_iam_role_policy_attachment.additional_jsons,
    aws_iam_role_policy_attachment.additional_many,
    aws_iam_role_policy_attachment.additional_one,
    aws_iam_role_policy_attachment.async,
    aws_iam_role_policy_attachment.logs,
    aws_iam_role_policy_attachment.dead_letter,
    aws_iam_role_policy_attachment.vpc,
    aws_iam_role_policy_attachment.tracing,
  ]
}
```

---

S3

#### codepipeline_s3_bucket[0]

SSE-S3 · 公開ブロック
module.codepipeline_s3_bucket.aws_s3_bucket.this[0]

##### 設定

**暗号化**
SSE-S3
**バージョニング**
無効
**パブリックアクセス**
すべてブロック
全項目（5 件）
**bucket**
var.bucket（未確定）
**bucket_prefix**
codepipeline-us-west-2-
**object_lock_enabled**
false
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 入力（1 件）

- CodePipeline pipeline-ecsdemo-queue-proc アーティファクト 依存

###### 関連（7 件）

- iam_policy_document codebuild_ci[0]
- iam_policy_document codepipeline_ci_cd[0]
- s3_bucket_policy codepipeline_s3_bucket[0]
- s3_bucket_public_access_block codepipeline_s3_bucket[0]
- s3_bucket_server_side_encryption_configuration codepipeline_s3_bucket[0]
- iam_policy_document deny_insecure_transport[0]
- iam_policy_document require_latest_tls[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.codepipeline_s3_bucket.aws_s3_bucket.this[0] codepipeline_s3_bucket/main.tf:25

```
resource "aws_s3_bucket" "this" {
  count = local.create_bucket ? 1 : 0

  bucket        = var.bucket
  bucket_prefix = var.bucket_prefix

  force_destroy       = var.force_destroy
  object_lock_enabled = var.object_lock_enabled
  tags                = var.tags
}
```

---

S3

#### destination_s3_bucket[0]

SSE-S3 · 公開ブロック
module.destination_s3_bucket.aws_s3_bucket.this[0]

##### 設定

**暗号化**
SSE-S3
**バージョニング**
無効
**パブリックアクセス**
すべてブロック
全項目（5 件）
**bucket**
var.bucket（未確定）
**bucket_prefix**
ecsdemo-queue-proc-dst-us-west-2-
**object_lock_enabled**
false
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 入力（1 件）

- ECS Service ecsdemo-queue-proc s3:DeleteObject/GetBucketLocation/GetObject ほか 2 件 権限

###### 関連（6 件）

- iam_policy_document task_queue
- s3_bucket_policy destination_s3_bucket[0]
- s3_bucket_public_access_block destination_s3_bucket[0]
- s3_bucket_server_side_encryption_configuration destination_s3_bucket[0]
- iam_policy_document deny_insecure_transport[0]
- iam_policy_document require_latest_tls[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.destination_s3_bucket.aws_s3_bucket.this[0] destination_s3_bucket/main.tf:25

```
resource "aws_s3_bucket" "this" {
  count = local.create_bucket ? 1 : 0

  bucket        = var.bucket
  bucket_prefix = var.bucket_prefix

  force_destroy       = var.force_destroy
  object_lock_enabled = var.object_lock_enabled
  tags                = var.tags
}
```

---

S3

#### source_s3_bucket[0]

SSE-S3 · 公開ブロック
module.source_s3_bucket.aws_s3_bucket.this[0]

##### 設定

**暗号化**
SSE-S3
**バージョニング**
無効
**パブリックアクセス**
すべてブロック
**イベント通知**
s3:ObjectCreated:Copy, s3:ObjectCreated:Post, s3:ObjectCreated:Put（ecsproc/） → SQS
全項目（5 件）
**bucket**
var.bucket（未確定）
**bucket_prefix**
ecsdemo-queue-proc-src-us-west-2-
**object_lock_enabled**
false
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 入力（1 件）

- ECS Service ecsdemo-queue-proc s3:DeleteObject/GetBucketLocation/GetObject ほか 2 件 権限

###### 出力（1 件）

- SQS ecsdemo-queue-proc-processing-queue s3:ObjectCreated:Copy, s3:ObjectCreated:Post, s3:ObjectCreated:Put 依存

###### 関連（8 件）

- s3_bucket_notification bucket_notification
- iam_policy_document task_queue
- s3_bucket_policy source_s3_bucket[0]
- s3_bucket_public_access_block source_s3_bucket[0]
- s3_bucket_server_side_encryption_configuration source_s3_bucket[0]
- iam_policy_document deny_insecure_transport[0]
- iam_policy_document require_latest_tls[0]
- iam_policy_document sqs[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.source_s3_bucket.aws_s3_bucket.this[0] source_s3_bucket/main.tf:25

```
resource "aws_s3_bucket" "this" {
  count = local.create_bucket ? 1 : 0

  bucket        = var.bucket
  bucket_prefix = var.bucket_prefix

  force_destroy       = var.force_destroy
  object_lock_enabled = var.object_lock_enabled
  tags                = var.tags
}
```

---

IAM Role

#### codebuild_ci[0]

trust: codebuild
module.codebuild_ci.aws_iam_role.this[0]

##### 設定

**信頼する相手**
codebuild.amazonaws.com
**マネージドポリシー**
module.codebuild_ci.aws_iam_policy.this[0]
**最大セッション**
1時間
全項目（11 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Effect**
Allow
**Principal**
**Service**
codebuild.amazonaws.com
**Sid**
CodebuildAssumeRole
**Version**
2012-10-17
**max_session_duration**
3600
**name**
var.iam_role_use_name_prefix, var.iam_role_name（未確定）
**name_prefix**
var.iam_role_use_name_prefix, var.iam_role_name（未確定）
**path**
/
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 入力（1 件）

- CodeBuild codebuild-ecsdemo-queue-proc サービスロール 権限の利用

###### 出力（4 件）

- S3 codepipeline_s3_bucket[0] s3:GetBucketAcl/GetObject/GetObjectVersion ほか 2 件 許可
- ECR ecsdemo-queue-proc ecr:BatchCheckLayerAvailability/BatchGetImage/CompleteLayerUpload ほか 4 件 許可
- ECS すべての ECS ecs:DescribeTaskDefinition/RegisterTaskDefinition 全リソース許可
- IAM すべての IAM iam:PassRole 全リソース許可

###### 関連（3 件）

- iam_policy_document assume_role_policy[0]
- random_id this
- iam_role_policy_attachment codebuild_ci[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.codebuild_ci.aws_iam_role.this[0] ../../modules/codebuild/main.tf:88

```
resource "aws_iam_role" "this" {
  count = var.create_iam_role ? 1 : 0

  name               = var.iam_role_use_name_prefix ? null : var.iam_role_name
  name_prefix        = var.iam_role_use_name_prefix ? "${var.iam_role_name}-" : null
  assume_role_policy = data.aws_iam_policy_document.assume_role_policy[0].json

  tags = var.tags
}
```

---

IAM Role

#### codepipeline_ci_cd[0]

trust: codepipeline
module.codepipeline_ci_cd.aws_iam_role.this[0]

##### 設定

**信頼する相手**
codepipeline.amazonaws.com
**マネージドポリシー**
module.codepipeline_ci_cd.aws_iam_policy.this[0]
**最大セッション**
1時間
全項目（11 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Effect**
Allow
**Principal**
**Service**
codepipeline.amazonaws.com
**Sid**
CodepipelineAssumeRole
**Version**
2012-10-17
**max_session_duration**
3600
**name**
var.iam_role_use_name_prefix, var.iam_role_name（未確定）
**name_prefix**
var.iam_role_use_name_prefix, var.iam_role_name（未確定）
**path**
/
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 入力（1 件）

- CodePipeline pipeline-ecsdemo-queue-proc サービスロール 権限の利用

###### 出力（5 件）

- S3 codepipeline_s3_bucket[0] s3:GetBucketAcl/GetObject/GetObjectVersion ほか 2 件 許可
- CodeBuild すべての CodeBuild codebuild:BatchGetBuildBatches/BatchGetBuilds/StartBuild ほか 3 件 全リソース許可
- CodeDeploy すべての CodeDeploy codedeploy:CreateDeployment/GetApplication/GetApplicationRevision ほか 12 件 全リソース許可
- ECS すべての ECS ecs:CreateTaskSet/DeleteTaskSet/DeregisterContainerInstance ほか 17 件 全リソース許可
- IAM すべての IAM iam:PassRole 全リソース許可

###### 関連（4 件）

- iam_policy_document assume_role_policy[0]
- random_id this
- iam_role_policy_attachment codepipeline_ci_cd[0]
- iam_policy_document repository[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.codepipeline_ci_cd.aws_iam_role.this[0] ../../modules/codepipeline/main.tf:79

```
resource "aws_iam_role" "this" {
  count = var.create_iam_role ? 1 : 0

  name               = var.iam_role_use_name_prefix ? null : var.iam_role_name
  name_prefix        = var.iam_role_use_name_prefix ? "${var.iam_role_name}-" : null
  assume_role_policy = data.aws_iam_policy_document.assume_role_policy[0].json

  tags = var.tags
}
```

---

IAM Role

#### lambda[0]

trust: lambda
module.lambda_function.aws_iam_role.lambda[0]

##### 設定

**信頼する相手**
lambda.amazonaws.com
**マネージドポリシー**
module.lambda_function.aws_iam_policy.additional_json[0]
module.lambda_function.aws_iam_policy.logs[0]
**外部の対象**
arn:aws:ssm:us-west-2:123456789012:parameter
**最大セッション**
1時間
全項目（9 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Effect**
Allow
**Principal**
**Service**
lambda.amazonaws.com
**Version**
2012-10-17
**max_session_duration**
3600
**name**
local.role_name（未確定）
**path**
/
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 入力（1 件）

- Lambda lambda_function[0] 実行ロール 権限の利用

###### 出力（13 件）

- SQS ecsdemo-queue-proc-processing-queue sqs:GetQueueAttributes 許可
- SSM パラメータ PIPELINE_ECS_CLUSTER ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ENABLED ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ECS_MAX_TASKS ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_CONTAINER ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_DEFINITION ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_SECURITYGROUP ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_SUBNET ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_S3_DEST_BUCKET ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_S3_DEST_PREFIX ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_UNPROCESSED_SQS_URL ssm:DescribeParameters/GetParameters 許可
- IAM すべての IAM iam:PassRole 全リソース許可
- ECS すべての ECS ecs:Describe*/DescribeTasks/List* ほか 4 件 全リソース許可

###### 関連（4 件）

- iam_policy_document assume_role[0]
- random_id this
- iam_role_policy_attachment additional_json[0]
- iam_role_policy_attachment logs[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.lambda_function.aws_iam_role.lambda[0] lambda_function/iam.tf:94

```
resource "aws_iam_role" "lambda" {
  count = local.create_role ? 1 : 0

  name                  = local.role_name
  description           = var.role_description
  path                  = var.role_path
  force_detach_policies = var.role_force_detach_policies
  permissions_boundary  = var.role_permissions_boundary
  assume_role_policy    = data.aws_iam_policy_document.assume_role[0].json
  max_session_duration  = var.role_maximum_session_duration

  tags = merge(var.tags, var.role_tags)
}
```

---

IAM Role

#### task_exec[0]

trust: ecs-tasks
module.ecs_service.aws_iam_role.task_exec[0]

##### 設定

**信頼する相手**
ecs-tasks.amazonaws.com
**マネージドポリシー**
module.ecs_service.aws_iam_policy.task_exec[0]
**外部の対象**
arn:aws:secretsmanager:*:*:secret:*
**最大セッション**
1時間
全項目（12 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Effect**
Allow
**Principal**
**Service**
ecs-tasks.amazonaws.com
**Sid**
ECSTaskExecutionAssumeRole
**Version**
2012-10-17
**description**
Task execution role for ecsdemo-queue-proc
**max_session_duration**
3600
**name**
var.task_exec_iam_role_use_name_prefix, local.task_exec_iam_role_name（未確定）
**name_prefix**
ecsdemo-queue-proc-
**path**
/
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 入力（1 件）

- ECS Service ecsdemo-queue-proc タスク実行ロール 権限の利用

###### 出力（11 件）

- SSM パラメータ PIPELINE_ECS_CLUSTER ssm:GetParameters 許可
- SSM パラメータ PIPELINE_ENABLED ssm:GetParameters 許可
- SSM パラメータ PIPELINE_ECS_MAX_TASKS ssm:GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_CONTAINER ssm:GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_DEFINITION ssm:GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_SECURITYGROUP ssm:GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_SUBNET ssm:GetParameters 許可
- SSM パラメータ PIPELINE_S3_DEST_BUCKET ssm:GetParameters 許可
- SSM パラメータ PIPELINE_S3_DEST_PREFIX ssm:GetParameters 許可
- SSM パラメータ PIPELINE_UNPROCESSED_SQS_URL ssm:GetParameters 許可
- ECR すべての ECR ecr:GetDownloadUrlForLayer/BatchGetImage/BatchCheckLayerAvailability 全リソース許可

###### 関連（4 件）

- iam_policy_document task_exec_assume[0]
- iam_policy_document repository[0]
- ECS タスク定義 ecsdemo-queue-proc
- iam_role_policy_attachment task_exec[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_service.aws_iam_role.task_exec[0] ecs_service/modules/service/main.tf:780

```
resource "aws_iam_role" "task_exec" {
  count = local.create_task_exec_iam_role ? 1 : 0

  name        = var.task_exec_iam_role_use_name_prefix ? null : local.task_exec_iam_role_name
  name_prefix = var.task_exec_iam_role_use_name_prefix ? "${local.task_exec_iam_role_name}-" : null
  path        = var.task_exec_iam_role_path
  description = coalesce(var.task_exec_iam_role_description, "Task execution role for ${local.task_exec_iam_role_name}")

  assume_role_policy    = data.aws_iam_policy_document.task_exec_assume[0].json
  max_session_duration  = var.task_exec_iam_role_max_session_duration
  permissions_boundary  = var.task_exec_iam_role_permissions_boundary
  force_detach_policies = true

  tags = merge(var.tags, var.task_exec_iam_role_tags)
}
```

---

IAM Role

#### tasks[0]

trust: ecs-tasks
module.ecs_service.aws_iam_role.tasks[0]

##### 設定

**信頼する相手**
ecs-tasks.amazonaws.com
**インラインポリシー**
1 件
**マネージドポリシー**
ecsdemo-queue-proc-queue
**外部の対象**
arn:aws:ssm:us-west-2:123456789012:parameter
**最大セッション**
1時間
全項目（13 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Condition**
**ArnLike**
**aws:SourceArn**
arn:aws:ecs:us-west-2:123456789012:*
**StringEquals**
**aws:SourceAccount**
123456789012
**Effect**
Allow
**Principal**
**Service**
ecs-tasks.amazonaws.com
**Sid**
ECSTasksAssumeRole
**Version**
2012-10-17
**max_session_duration**
3600
**name**
var.tasks_iam_role_use_name_prefix, local.tasks_iam_role_name（未確定）
**name_prefix**
ecsdemo-queue-proc-
**path**
/
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 入力（1 件）

- ECS Service ecsdemo-queue-proc タスクロール 権限の利用

###### 出力（14 件）

- SQS ecsdemo-queue-proc-processing-queue sqs:ChangeMessageVisibility/ChangeMessageVisibilityBatch/DeleteMessage ほか 5 件 許可
- S3 source_s3_bucket[0] s3:DeleteObject/GetBucketLocation/GetObject ほか 2 件 許可
- S3 destination_s3_bucket[0] s3:DeleteObject/GetBucketLocation/GetObject ほか 2 件 許可
- SSM パラメータ PIPELINE_ECS_CLUSTER ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ENABLED ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ECS_MAX_TASKS ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_CONTAINER ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_DEFINITION ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_SECURITYGROUP ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_ECS_TASK_SUBNET ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_S3_DEST_BUCKET ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_S3_DEST_PREFIX ssm:DescribeParameters/GetParameters 許可
- SSM パラメータ PIPELINE_UNPROCESSED_SQS_URL ssm:DescribeParameters/GetParameters 許可
- Systems Manager の接続 すべての Systems Manager の接続 ssmmessages:OpenDataChannel/OpenControlChannel/CreateDataChannel ほか 1 件 全リソース許可

###### 関連（4 件）

- iam_policy_document tasks_assume[0]
- ECS タスク定義 ecsdemo-queue-proc
- iam_role_policy_attachment tasks[TaskQueue]
- iam_role_policy tasks[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_service.aws_iam_role.tasks[0] ecs_service/modules/service/main.tf:945

```
resource "aws_iam_role" "tasks" {
  count = local.create_tasks_iam_role ? 1 : 0

  name        = var.tasks_iam_role_use_name_prefix ? null : local.tasks_iam_role_name
  name_prefix = var.tasks_iam_role_use_name_prefix ? "${local.tasks_iam_role_name}-" : null
  path        = var.tasks_iam_role_path
  description = var.tasks_iam_role_description

  assume_role_policy    = data.aws_iam_policy_document.tasks_assume[0].json
  permissions_boundary  = var.tasks_iam_role_permissions_boundary
  force_detach_policies = true

  tags = merge(var.tags, var.tasks_iam_role_tags)
}
```

---

CodeBuild

#### codebuild-ecsdemo-queue-proc

module.codebuild_ci.aws_codebuild_project.this

##### 問題（1 件）

- ▲ 無制限の権限（ecr:GetAuthorizationToken, ecs:DescribeTaskDefinition/RegisterTaskDefinition, iam:PassRole, logs:CreateLogGroup/CreateLogStream/PutLogEvents）（broad-permission）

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
var.description（未確定）
**environment**
**compute_type**
BUILD_GENERAL1_SMALL
**image**
aws/codebuild/standard:4.0
**image_pull_credentials_type**
CODEBUILD
**privileged_mode**
true
**type**
LINUX_CONTAINER
**name**
codebuild-ecsdemo-queue-proc
**project_visibility**
PRIVATE
**queued_timeout**
480
**service_role**
var.service_role（未確定）
**source**
**buildspec**
./application-code/container-queue-proc/templates/buildspec.yml
**type**
CODEPIPELINE
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 入力（1 件）

- CodePipeline pipeline-ecsdemo-queue-proc ステージ 依存

###### 出力（1 件）

- ECR ecsdemo-queue-proc ecr:PutImage/UploadLayerPart/BatchGetImage ほか 1 件 依存

###### 関連（3 件）

- IAM Role codebuild_ci[0]
- ECS タスク定義 ecsdemo-queue-proc
- s3_bucket_policy destination_s3_bucket[0]

##### 許可なしの参照（2 件）

- ? ecsdemo-queue-proc-processing-queue 許可なし
- ? destination_s3_bucket[0] 許可なし

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.codebuild_ci.aws_codebuild_project.this ../../modules/codebuild/main.tf:3

```
resource "aws_codebuild_project" "this" {
  name          = var.name
  description   = var.description
  build_timeout = var.build_timeout
  service_role  = var.service_role

  artifacts {
    type = "CODEPIPELINE"
  }

  dynamic "environment" {
    for_each = [var.environment]

    content {
      compute_type                = try(environment.value.compute_type, "BUILD_GENERAL1_SMALL")
      image                       = try(environment.value.image, "aws/codebuild/standard:4.0")
      image_pull_credentials_type = try(environment.value.image_pull_credentials_type, null)
      type                        = try(environment.value.type, "LINUX_CONTAINER")
      privileged_mode             = try(environment.value.privileged_mode, null)

      dynamic "environment_variable" {
        for_each = try(environment.value.environment_variables, [])

        content {
          name  = environment_variable.value.name
          value = environment_variable.value.value
          type  = try(environment_variable.value.type, null)
        }
      }
    }
  }

  dynamic "logs_config" {
    for_each = length(var.logs_config) > 0 ? [var.logs_config] : []

    content {
      dynamic "cloudwatch_logs" {
        for_each = try([logs_config.value.cloudwatch_logs], [])

        content {
          group_name  = try(cloudwatch_logs.value.group_name, null)
          status      = try(cloudwatch_logs.value.status, null)
          stream_name = try(cloudwatch_logs.value.stream_name, null)
        }
      }

      dynamic "s3_logs" {
        for_each = try([logs_config.value.s3_logs], [])

        content {
          encryption_disabled = try(s3_logs.value.encryption_disabled, null)
          location            = try(s3_logs.value.location, null)
          status              = try(s3_logs.value.status, null)
          bucket_owner_access = try(s3_logs.value.bucket_owner_access, null)
        }
      }
    }
  }

  source {
    type      = "CODEPIPELINE"
    buildspec = var.buildspec_path
  }

  tags = var.tags
}
```

---

CodePipeline

#### pipeline-ecsdemo-queue-proc

module.codepipeline_ci_cd.aws_codepipeline.this

##### 問題（1 件）

- ▲ 無制限の権限（codebuild:BatchGetBuildBatches/BatchGetBuilds/StartBuild ほか 2 件, codebuild:ListBuilds, codedeploy:CreateDeployment/GetApplication/GetApplicationRevision ほか 3 件, codedeploy:CreateDeploymentConfig/CreateDeploymentGroup/GetDeploymentConfig ほか 6 件, ecs:CreateTaskSet/DeleteTaskSet/DeregisterContainerInstance ほか 17 件, iam:PassRole, logs:CreateLogGroup/CreateLogStream/PutLogEvents）（broad-permission）

##### 設定

**artifact_store**
**location**
var.s3_bucket.s3_bucket_id（未確定）
**type**
S3
**execution_mode**
SUPERSEDED
**name**
pipeline-ecsdemo-queue-proc
**pipeline_type**
V1
**role_arn**
var.service_role（未確定）
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 出力（2 件）

- CodeBuild codebuild-ecsdemo-queue-proc ステージ 依存
- S3 codepipeline_s3_bucket[0] アーティファクト 依存

###### 関連（4 件）

- IAM Role codepipeline_ci_cd[0]
- s3_bucket_policy codepipeline_s3_bucket[0]
- secretsmanager_secret_version github_token
- codestarnotifications_notification_rule pipeline-ecsdemo-queue-proc_pipeline_execution_status

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.codepipeline_ci_cd.aws_codepipeline.this ../../modules/codepipeline/main.tf:3

```
resource "aws_codepipeline" "this" {
  name     = var.name
  role_arn = var.service_role

  artifact_store {
    location = var.s3_bucket.s3_bucket_id
    type     = "S3"
  }

  dynamic "stage" {
    for_each = try(var.stage, [])

    content {
      name = stage.value.name
      dynamic "action" {
        for_each = try(stage.value.action, [])

        content {
          name             = action.value.name
          category         = action.value.category
          owner            = action.value.owner
          provider         = action.value.provider
          version          = try(action.value.version)
          input_artifacts  = try(action.value.input_artifacts, [])
          output_artifacts = try(action.value.output_artifacts, [])
          configuration    = try(action.value.configuration, {})
        }
      }
    }
  }

  lifecycle {
    # prevents github OAuthToken from causing updates, since it's removed from state file
    ignore_changes = [stage[0].action[0].configuration]
  }

  tags = var.tags
}
```

---

ECR

#### ecsdemo-queue-proc

module.ecr.aws_ecr_repository.this[0]

##### 問題（0 件）

- ？ 到達性 未評価（internet-reachable）

##### 設定

**encryption_configuration**
**encryption_type**
AES256
**kms_key**
var.repository_kms_key（未確定）
**image_scanning_configuration**
**scan_on_push**
true
**image_tag_mutability**
IMMUTABLE
**name**
ecsdemo-queue-proc
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints

##### つながり

###### 入力（1 件）

- CodeBuild codebuild-ecsdemo-queue-proc ecr:PutImage/UploadLayerPart/BatchGetImage ほか 1 件 依存

###### 関連（2 件）

- iam_policy_document codebuild_ci[0]
- ecr_repository_policy ecr[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecr.aws_ecr_repository.this[0] ecr/main.tf:178

```
resource "aws_ecr_repository" "this" {
  count = local.create_private_repository ? 1 : 0

  name                 = var.repository_name
  image_tag_mutability = var.repository_image_tag_mutability

  encryption_configuration {
    encryption_type = var.repository_encryption_type
    kms_key         = var.repository_kms_key
  }

  force_delete = var.repository_force_delete

  image_scanning_configuration {
    scan_on_push = var.repository_image_scan_on_push
  }

  tags = var.tags
}
```

---

SSM パラメータ

#### PIPELINE_ECS_CLUSTER

aws_ssm_parameter.ecs_cluster_name

##### 設定

**name**
PIPELINE_ECS_CLUSTER
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**type**
String
**value**
(sensitive)

##### つながり

###### 入力（3 件）

- IAM Role task_exec[0] ssm:GetParameters 許可
- IAM Role tasks[0] ssm:DescribeParameters/GetParameters 許可
- IAM Role lambda[0] ssm:DescribeParameters/GetParameters 許可

###### 関連（1 件）

- ecs_cluster core-infra

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_ssm_parameter.ecs_cluster_name main.tf:241

```
resource "aws_ssm_parameter" "ecs_cluster_name" {
  name  = "PIPELINE_ECS_CLUSTER"
  type  = "String"
  value = "********"

  tags = local.tags
}
```

---

SSM パラメータ

#### PIPELINE_ECS_MAX_TASKS

aws_ssm_parameter.ecs_pipeline_max_tasks

##### 設定

**name**
PIPELINE_ECS_MAX_TASKS
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**type**
String
**value**
(sensitive)

##### つながり

###### 入力（3 件）

- IAM Role task_exec[0] ssm:GetParameters 許可
- IAM Role tasks[0] ssm:DescribeParameters/GetParameters 許可
- IAM Role lambda[0] ssm:DescribeParameters/GetParameters 許可

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_ssm_parameter.ecs_pipeline_max_tasks main.tf:209

```
resource "aws_ssm_parameter" "ecs_pipeline_max_tasks" {
  name  = "PIPELINE_ECS_MAX_TASKS"
  type  = "String"
  value = "********"

  tags = local.tags
}
```

---

SSM パラメータ

#### PIPELINE_ECS_TASK_CONTAINER

aws_ssm_parameter.ecs_task_container_name

##### 設定

**name**
PIPELINE_ECS_TASK_CONTAINER
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**type**
String
**value**
(sensitive)

##### つながり

###### 入力（3 件）

- IAM Role task_exec[0] ssm:GetParameters 許可
- IAM Role tasks[0] ssm:DescribeParameters/GetParameters 許可
- IAM Role lambda[0] ssm:DescribeParameters/GetParameters 許可

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_ssm_parameter.ecs_task_container_name main.tf:257

```
resource "aws_ssm_parameter" "ecs_task_container_name" {
  name  = "PIPELINE_ECS_TASK_CONTAINER"
  type  = "String"
  value = "********"

  tags = local.tags
}
```

---

SSM パラメータ

#### PIPELINE_ECS_TASK_DEFINITION

aws_ssm_parameter.ecs_task_definition

##### 設定

**name**
PIPELINE_ECS_TASK_DEFINITION
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**type**
String
**value**
module.ecs_service.task_definition_arn（未確定）

##### つながり

###### 入力（3 件）

- IAM Role task_exec[0] ssm:GetParameters 許可
- IAM Role tasks[0] ssm:DescribeParameters/GetParameters 許可
- IAM Role lambda[0] ssm:DescribeParameters/GetParameters 許可

###### 関連（1 件）

- ECS タスク定義 ecsdemo-queue-proc

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_ssm_parameter.ecs_task_definition main.tf:249

```
resource "aws_ssm_parameter" "ecs_task_definition" {
  name  = "PIPELINE_ECS_TASK_DEFINITION"
  type  = "String"
  value = "********"

  tags = local.tags
}
```

---

SSM パラメータ

#### PIPELINE_ECS_TASK_SECURITYGROUP

aws_ssm_parameter.ecs_task_security_group

##### 設定

**name**
PIPELINE_ECS_TASK_SECURITYGROUP
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**type**
String
**value**
module.ecs_service.security_group_id（未確定）

##### つながり

###### 入力（3 件）

- IAM Role task_exec[0] ssm:GetParameters 許可
- IAM Role tasks[0] ssm:DescribeParameters/GetParameters 許可
- IAM Role lambda[0] ssm:DescribeParameters/GetParameters 許可

###### 関連（1 件）

- security_group ecsdemo-queue-proc

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_ssm_parameter.ecs_task_security_group main.tf:273

```
resource "aws_ssm_parameter" "ecs_task_security_group" {
  name  = "PIPELINE_ECS_TASK_SECURITYGROUP"
  type  = "String"
  value = "********"

  tags = local.tags
}
```

---

SSM パラメータ

#### PIPELINE_ECS_TASK_SUBNET

aws_ssm_parameter.ecs_task_subnet

##### 設定

**name**
PIPELINE_ECS_TASK_SUBNET
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**type**
String
**value**
(sensitive)

##### つながり

###### 入力（3 件）

- IAM Role task_exec[0] ssm:GetParameters 許可
- IAM Role tasks[0] ssm:DescribeParameters/GetParameters 許可
- IAM Role lambda[0] ssm:DescribeParameters/GetParameters 許可

###### 関連（1 件）

- subnets private

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_ssm_parameter.ecs_task_subnet main.tf:265

```
resource "aws_ssm_parameter" "ecs_task_subnet" {
  name  = "PIPELINE_ECS_TASK_SUBNET"
  type  = "String"
  value = "********"

  tags = local.tags
}
```

---

SSM パラメータ

#### PIPELINE_ENABLED

aws_ssm_parameter.ecs_pipeline_enabled

##### 設定

**name**
PIPELINE_ENABLED
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**type**
String
**value**
(sensitive)

##### つながり

###### 入力（3 件）

- IAM Role task_exec[0] ssm:GetParameters 許可
- IAM Role tasks[0] ssm:DescribeParameters/GetParameters 許可
- IAM Role lambda[0] ssm:DescribeParameters/GetParameters 許可

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_ssm_parameter.ecs_pipeline_enabled main.tf:201

```
resource "aws_ssm_parameter" "ecs_pipeline_enabled" {
  name  = "PIPELINE_ENABLED"
  type  = "String"
  value = "********"

  tags = local.tags
}
```

---

SSM パラメータ

#### PIPELINE_S3_DEST_BUCKET

aws_ssm_parameter.s3_destination_bucket

##### 設定

**name**
PIPELINE_S3_DEST_BUCKET
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**type**
String
**value**
module.destination_s3_bucket.s3_bucket_arn（未確定）

##### つながり

###### 入力（3 件）

- IAM Role task_exec[0] ssm:GetParameters 許可
- IAM Role tasks[0] ssm:DescribeParameters/GetParameters 許可
- IAM Role lambda[0] ssm:DescribeParameters/GetParameters 許可

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_ssm_parameter.s3_destination_bucket main.tf:225

```
resource "aws_ssm_parameter" "s3_destination_bucket" {
  name  = "PIPELINE_S3_DEST_BUCKET"
  type  = "String"
  value = "********"

  tags = local.tags
}
```

---

SSM パラメータ

#### PIPELINE_S3_DEST_PREFIX

aws_ssm_parameter.s3_destination_prefix

##### 設定

**name**
PIPELINE_S3_DEST_PREFIX
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**type**
String
**value**
(sensitive)

##### つながり

###### 入力（3 件）

- IAM Role task_exec[0] ssm:GetParameters 許可
- IAM Role tasks[0] ssm:DescribeParameters/GetParameters 許可
- IAM Role lambda[0] ssm:DescribeParameters/GetParameters 許可

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_ssm_parameter.s3_destination_prefix main.tf:233

```
resource "aws_ssm_parameter" "s3_destination_prefix" {
  name  = "PIPELINE_S3_DEST_PREFIX"
  type  = "String"
  value = "********"

  tags = local.tags
}
```

---

SSM パラメータ

#### PIPELINE_UNPROCESSED_SQS_URL

aws_ssm_parameter.sqs_processing_queue

##### 設定

**name**
PIPELINE_UNPROCESSED_SQS_URL
**tags**
**Blueprint**
ecsdemo-queue-proc
**GithubRepo**
github.com/aws-ia/ecs-blueprints
**type**
String
**value**
(sensitive)

##### つながり

###### 入力（3 件）

- IAM Role task_exec[0] ssm:GetParameters 許可
- IAM Role tasks[0] ssm:DescribeParameters/GetParameters 許可
- IAM Role lambda[0] ssm:DescribeParameters/GetParameters 許可

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_ssm_parameter.sqs_processing_queue main.tf:217

```
resource "aws_ssm_parameter" "sqs_processing_queue" {
  name  = "PIPELINE_UNPROCESSED_SQS_URL"
  type  = "String"
  value = "********"

  tags = local.tags
}
```
