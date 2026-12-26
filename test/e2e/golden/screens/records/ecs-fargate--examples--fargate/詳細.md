# ecs-fargate/examples/fargate の各リソースの詳細

ALB

#### fargate

未確定 · HTTP:80
ex-fargate · module.alb.aws_lb.this[0]

##### 設定

**スキーム**
未確定
**リスナー**
HTTP:80 → fixed-response
**アイドルタイムアウト**
60秒
**不正なヘッダーを破棄**
有効
**削除保護**
無効
**アウトバウンド**
10.0.0.0/16 全ポート
全項目（24 件）
**client_keep_alive**
3600
**desync_mitigation_mode**
defensive
**drop_invalid_header_fields**
true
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
**enforce_security_group_inbound_rules_on_private_link_traffic**
var.enforce_security_group_inbound_rules_on_private_link_traffic（未確定）
**idle_timeout**
60
**internal**
var.internal（未確定）
**ip_address_type**
var.ip_address_type（未確定）
**load_balancer_type**
application
**name**
ex-fargate
**name_prefix**
var.name_prefix（未確定）
**preserve_host_header**
false
**region**
eu-west-1
**security_groups**
var.create_security_group, aws_security_group.this[0].id, aws_security_group.this, var.security_groups, var.security_groups（未確定）
**subnets**
var.subnets（未確定）
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs
**xff_header_processing_mode**
append

##### つながり

###### 入力（2 件）

- Internet Gateway fargate tcp/80 ネットワーク
- Internet Internet HTTP :80 依存

###### 出力（1 件）

- ECS Service fargate tcp/3000 ネットワーク HTTP :80 依存

###### 関連（5 件）

- security_group ex-fargate
- subnet ex-fargate
- subnet ex-fargate
- subnet ex-fargate
- lb_listener ex-fargate

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.alb.aws_lb.this[0] alb/main.tf:13

```
resource "aws_lb" "this" {
  count = local.create ? 1 : 0

  region = var.region

  dynamic "access_logs" {
    for_each = var.access_logs != null ? [var.access_logs] : []

    content {
      bucket  = access_logs.value.bucket
      enabled = access_logs.value.enabled
      prefix  = access_logs.value.prefix
    }
  }

  client_keep_alive = var.client_keep_alive

  dynamic "connection_logs" {
    for_each = var.connection_logs != null ? [var.connection_logs] : []

    content {
      bucket  = connection_logs.value.bucket
      enabled = connection_logs.value.enabled
      prefix  = connection_logs.value.prefix
    }
  }

  customer_owned_ipv4_pool                                     = var.customer_owned_ipv4_pool
  desync_mitigation_mode                                       = var.desync_mitigation_mode
  dns_record_client_routing_policy                             = var.dns_record_client_routing_policy
  drop_invalid_header_fields                                   = var.drop_invalid_header_fields
  enable_cross_zone_load_balancing                             = var.enable_cross_zone_load_balancing
  enable_deletion_protection                                   = var.enable_deletion_protection
  enable_http2                                                 = var.enable_http2
  enable_tls_version_and_cipher_suite_headers                  = var.enable_tls_version_and_cipher_suite_headers
  enable_waf_fail_open                                         = var.enable_waf_fail_open
  enable_xff_client_port                                       = var.enable_xff_client_port
  enable_zonal_shift                                           = var.enable_zonal_shift
  enforce_security_group_inbound_rules_on_private_link_traffic = var.enforce_security_group_inbound_rules_on_private_link_traffic
  idle_timeout                                                 = var.idle_timeout
  internal                                                     = var.internal
  ip_address_type                                              = var.ip_address_type

  dynamic "health_check_logs" {
    for_each = var.health_check_logs != null ? [var.health_check_logs] : []
    content {
      bucket  = health_check_logs.value.bucket
      enabled = health_check_logs.value.enabled
      prefix  = health_check_logs.value.prefix
    }
  }

  dynamic "ipam_pools" {
    for_each = var.ipam_pools != null ? [var.ipam_pools] : []

    content {
      ipv4_ipam_pool_id = ipam_pools.value.ipv4_ipam_pool_id
    }
  }

  load_balancer_type = var.load_balancer_type

  dynamic "minimum_load_balancer_capacity" {
    for_each = var.minimum_load_balancer_capacity != null ? [var.minimum_load_balancer_capacity] : []

    content {
      capacity_units = minimum_load_balancer_capacity.value.capacity_units
    }
  }

  name                 = var.name
  name_prefix          = var.name_prefix
  preserve_host_header = var.preserve_host_header
  security_groups      = var.create_security_group ? concat([aws_security_group.this[0].id], var.security_groups) : var.security_groups

  dynamic "subnet_mapping" {
    for_each = var.subnet_mapping != null ? var.subnet_mapping : []

    content {
      allocation_id        = subnet_mapping.value.allocation_id
      ipv6_address         = subnet_mapping.value.ipv6_address
      private_ipv4_address = subnet_mapping.value.private_ipv4_address
      subnet_id            = subnet_mapping.value.subnet_id
    }
  }

  subnets                    = var.subnets
  tags                       = var.tags
  xff_header_processing_mode = var.xff_header_processing_mode

  dynamic "timeouts" {
    for_each = var.timeouts != null ? [var.timeouts] : []

    content {
      create = timeouts.value.create
      update = timeouts.value.update
      delete = timeouts.value.delete
    }
  }

  lifecycle {
    ignore_changes = [
      tags["elasticbeanstalk:shared-elb-environment-count"]
    ]
  }
}
```

---

ECS Service

#### fargate

Fargate · 1 vCPU / 4 GB · ×1
ex-fargate · module.ecs_service.aws_ecs_service.this[0]

##### 問題（1 件）

- ▲ 無制限の権限（ecr:GetDownloadUrlForLayer/GetAuthorizationToken/BatchGetImage ほか 1 件, logs:PutLogEvents/CreateLogStream, ssmmessages:OpenDataChannel/OpenControlChannel/CreateDataChannel ほか 1 件）（broad-permission）

##### 設定

**起動タイプ**
Fargate
**タスク数**
1
**CPU / メモリ**
1 vCPU / 4 GB（X86_64）
**イメージ**
未確定
**パブリック IP**
無効
**ECS Exec**
有効
**アウトバウンド**
すべての宛先 全ポート
全項目（28 件）
**availability_zone_rebalancing**
var.availability_zone_rebalancing（未確定）
**cluster**
var.cluster_arn（未確定）
**deployment_configuration**
**bake_time_in_minutes**
2
**strategy**
BLUE_GREEN
**deployment_maximum_percent**
200
**deployment_minimum_healthy_percent**
66
**desired_count**
1
**enable_ecs_managed_tags**
true
**enable_execute_command**
true
**iam_role**
local.iam_role_arn（未確定）
**launch_type**
FARGATE
**load_balancer**
**container_name**
ecsdemo-frontend
**container_port**
3000
**name**
ex-fargate
**network_configuration**
**assign_public_ip**
false
**platform_version**
local.is_fargate, local.is_external_deployment, var.platform_version（未確定）
**region**
eu-west-1
**scheduling_strategy**
REPLICA
**service_connect_configuration**
**enabled**
true
**service**
**client_alias**
**dns_name**
ecsdemo-frontend
**port**
3000
**discovery_name**
ecsdemo-frontend
**port_name**
ecsdemo-frontend
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs
**ServiceTag**
Tag on service level
**task_definition**
local.task_definition（未確定）

##### つながり

###### 入力（1 件）

- ALB fargate tcp/3000 ネットワーク HTTP :80 依存

###### 関連（14 件）

- IAM Role fargate (ecs_service / tasks)
- IAM Role fargate (ecs_service / task_exec)
- ecs_cluster ex-fargate
- lb_target_group ex-fargate
- lb_target_group ex-fargate
- lb_listener_rule ex-fargate
- lb_listener_rule ex-fargate
- ECS タスク定義 ex-fargate
- security_group ex-fargate-service
- subnet ex-fargate
- subnet ex-fargate
- subnet ex-fargate
- service_discovery_http_namespace ex-fargate
- appautoscaling_target ex-fargate

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_service.aws_ecs_service.this[0] ../../modules/service/main.tf:39

```
resource "aws_ecs_service" "this" {
  count = local.create_service && !var.ignore_task_definition_changes ? 1 : 0

  region = var.region

  dynamic "alarms" {
    for_each = var.alarms != null ? [var.alarms] : []

    content {
      alarm_names = alarms.value.alarm_names
      enable      = alarms.value.enable
      rollback    = alarms.value.rollback
    }
  }

  availability_zone_rebalancing = var.availability_zone_rebalancing

  dynamic "capacity_provider_strategy" {
    # Set by task set if deployment controller is external
    for_each = !local.is_external_deployment && var.capacity_provider_strategy != null ? var.capacity_provider_strategy : {}

    content {
      base              = capacity_provider_strategy.value.base
      capacity_provider = capacity_provider_strategy.value.capacity_provider
      weight            = coalesce(capacity_provider_strategy.value.weight, 1)
    }
  }

  cluster = var.cluster_arn

  dynamic "deployment_circuit_breaker" {
    for_each = var.deployment_circuit_breaker != null ? [var.deployment_circuit_breaker] : []

    content {
      enable   = deployment_circuit_breaker.value.enable
      rollback = deployment_circuit_breaker.value.rollback
    }
  }

  dynamic "deployment_configuration" {
    for_each = var.deployment_configuration != null ? [var.deployment_configuration] : []

    content {
      strategy             = deployment_configuration.value.strategy
      bake_time_in_minutes = deployment_configuration.value.bake_time_in_minutes

      dynamic "linear_configuration" {
        for_each = deployment_configuration.value.linear_configuration != null ? [deployment_configuration.value.linear_configuration] : []

        content {
          step_bake_time_in_minutes = linear_configuration.value.step_bake_time_in_minutes
          step_percent              = linear_configuration.value.step_percent
        }
      }

      dynamic "canary_configuration" {
        for_each = deployment_configuration.value.canary_configuration != null ? [deployment_configuration.value.canary_configuration] : []

        content {
          canary_bake_time_in_minutes = canary_configuration.value.canary_bake_time_in_minutes
          canary_percent              = canary_configuration.value.canary_percent
        }
      }

      dynamic "lifecycle_hook" {
        for_each = deployment_configuration.value.lifecycle_hook != null ? deployment_configuration.value.lifecycle_hook : {}

        content {
          hook_target_arn  = lifecycle_hook.value.hook_target_arn
          role_arn         = try(coalesce(lifecycle_hook.value.role_arn, local.infrastructure_iam_role_arn))
          lifecycle_stages = lifecycle_hook.value.lifecycle_stages
          hook_details     = lifecycle_hook.value.hook_details
        }
      }
    }
  }

  dynamic "deployment_controller" {
    for_each = var.deployment_controller != null ? [var.deployment_controller] : []

    content {
      type = deployment_controller.value.type
    }
  }

  deployment_maximum_percent         = local.is_daemon || local.is_external_deployment ? null : var.deployment_maximum_percent
  deployment_minimum_healthy_percent = local.is_daemon || local.is_external_deployment ? null : var.deployment_minimum_healthy_percent
  desired_count                      = local.is_daemon || local.is_external_deployment ? null : var.desired_count
  enable_ecs_managed_tags            = var.enable_ecs_managed_tags
  enable_execute_command             = var.enable_execute_command
  force_delete                       = var.force_delete
  force_new_deployment               = local.is_external_deployment ? null : var.force_new_deployment
  health_check_grace_period_seconds  = var.health_check_grace_period_seconds
  iam_role                           = local.iam_role_arn
  launch_type                        = local.is_external_deployment || var.capacity_provider_strategy != null ? null : var.launch_type

  dynamic "load_balancer" {
    # Set by task set if deployment controller is external
    for_each = var.load_balancer != null ? var.load_balancer : {}

    content {
      container_name   = load_balancer.value.container_name
      container_port   = load_balancer.value.container_port
      elb_name         = load_balancer.value.elb_name
      target_group_arn = load_balancer.value.target_group_arn

      dynamic "advanced_configuration" {
        for_each = load_balancer.value.advanced_configuration != null ? [load_balancer.value.advanced_configuration] : []

        content {
          alternate_target_group_arn = advanced_configuration.value.alternate_target_group_arn
          production_listener_rule   = advanced_configuration.value.production_listener_rule
          role_arn                   = try(coalesce(advanced_configuration.value.role_arn, local.infrastructure_iam_role_arn))
          test_listener_rule         = advanced_configuration.value.test_listener_rule
        }
      }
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
    for_each = var.ordered_placement_strategy != null ? var.ordered_placement_strategy : []

    content {
      field = ordered_placement_strategy.value.field
      type  = ordered_placement_strategy.value.type
    }
  }

  dynamic "placement_constraints" {
    for_each = var.placement_constraints != null ? var.placement_constraints : {}

    content {
      expression = placement_constraints.value.expression
      type       = placement_constraints.value.type
    }
  }

  # Set by task set if deployment controller is external
  platform_version    = local.is_fargate && !local.is_external_deployment ? var.platform_version : null
  propagate_tags      = var.propagate_tags
  scheduling_strategy = local.is_fargate ? "REPLICA" : var.scheduling_strategy

  dynamic "service_connect_configuration" {
    for_each = var.service_connect_configuration != null ? [var.service_connect_configuration] : []

    content {
      enabled = service_connect_configuration.value.enabled

      dynamic "access_log_configuration" {
        for_each = service_connect_configuration.value.access_log_configuration != null ? [service_connect_configuration.value.access_log_configuration] : []

        content {
          format                   = access_log_configuration.value.format
          include_query_parameters = access_log_configuration.value.include_query_parameters
        }
      }

      dynamic "log_configuration" {
        for_each = service_connect_configuration.value.log_configuration != null ? [service_connect_configuration.value.log_configuration] : []

        content {
          log_driver = log_configuration.value.log_driver
          options    = log_configuration.value.options

          dynamic "secret_option" {
            for_each = log_configuration.value.secret_option != null ? log_configuration.value.secret_option : []

            content {
              name       = secret_option.value.name
              value_from = secret_option.value.value_from
            }
          }
        }
      }

      namespace = service_connect_configuration.value.namespace

      dynamic "service" {
        for_each = service_connect_configuration.value.service != null ? service_connect_configuration.value.service : []

        content {
          dynamic "client_alias" {
            for_each = service.value.client_alias != null ? [service.value.client_alias] : []

            content {
              dns_name = client_alias.value.dns_name
              port     = client_alias.value.port

              dynamic "test_traffic_rules" {
                for_each = client_alias.value.test_traffic_rules != null ? client_alias.value.test_traffic_rules : []

                content {
                  dynamic "header" {
                    for_each = test_traffic_rules.value.header != null ? [test_traffic_rules.value.header] : []

                    content {
                      name = header.value.name

                      dynamic "value" {
                        for_each = header.value.value != null ? [header.value.value] : []

                        content {
                          exact = value.value.exact
                        }
                      }
                    }
                  }
                }
              }
            }
          }

          discovery_name        = service.value.discovery_name
          ingress_port_override = service.value.ingress_port_override
          port_name             = service.value.port_name

          dynamic "timeout" {
            for_each = service.value.timeout != null ? [service.value.timeout] : []

            content {
              idle_timeout_seconds        = timeout.value.idle_timeout_seconds
              per_request_timeout_seconds = timeout.value.per_request_timeout_seconds
            }
          }

          dynamic "tls" {
            for_each = service.value.tls != null ? [service.value.tls] : []

            content {
              dynamic "issuer_cert_authority" {
                for_each = [tls.value.issuer_cert_authority]

                content {
                  aws_pca_authority_arn = issuer_cert_authority.value.aws_pca_authority_arn
                }
              }

              kms_key  = tls.value.kms_key
              role_arn = tls.value.role_arn
            }
          }
        }
      }
    }
  }

  dynamic "service_registries" {
    # Set by task set if deployment controller is external
    for_each = var.service_registries != null && !local.is_external_deployment ? [var.service_registries] : []

    content {
      container_name = service_registries.value.container_name
      container_port = service_registries.value.container_port
      port           = service_registries.value.port
      registry_arn   = service_registries.value.registry_arn
    }
  }

  sigint_rollback = try(var.deployment_configuration.strategy, null) == "BLUE_GREEN" ? var.sigint_rollback : null

  tags            = merge(var.tags, var.service_tags)
  task_definition = local.task_definition
  triggers        = var.triggers

  dynamic "volume_configuration" {
    for_each = var.volume_configuration != null ? [var.volume_configuration] : []

    content {
      name = try(volume_configuration.value.name, volume_configuration.key)

      dynamic "managed_ebs_volume" {
        for_each = [volume_configuration.value.managed_ebs_volume]

        content {
          encrypted        = managed_ebs_volume.value.encrypted
          file_system_type = managed_ebs_volume.value.file_system_type
          iops             = managed_ebs_volume.value.iops
          kms_key_id       = managed_ebs_volume.value.kms_key_id
          role_arn         = local.infrastructure_iam_role_arn
          size_in_gb       = managed_ebs_volume.value.size_in_gb
          snapshot_id      = managed_ebs_volume.value.snapshot_id

          dynamic "tag_specifications" {
            for_each = managed_ebs_volume.value.tag_specifications != null ? managed_ebs_volume.value.tag_specifications : []

            content {
              resource_type  = tag_specifications.value.resource_type
              propagate_tags = tag_specifications.value.propagate_tags
              tags           = tag_specifications.value.tags
            }
          }

          throughput                 = managed_ebs_volume.value.throughput
          volume_initialization_rate = managed_ebs_volume.value.volume_initialization_rate
          volume_type                = managed_ebs_volume.value.volume_type
        }
      }
    }
  }

  dynamic "vpc_lattice_configurations" {
    for_each = var.vpc_lattice_configurations != null ? [var.vpc_lattice_configurations] : []

    content {
      role_arn         = local.infrastructure_iam_role_arn
      target_group_arn = vpc_lattice_configurations.value.target_group_arn
      port_name        = vpc_lattice_configurations.value.port_name
    }
  }

  wait_for_steady_state = var.wait_for_steady_state

  dynamic "timeouts" {
    for_each = var.timeouts != null ? [var.timeouts] : []

    content {
      create = timeouts.value.create
      update = timeouts.value.update
      delete = timeouts.value.delete
    }
  }

  depends_on = [
    aws_iam_role_policy_attachment.service,
    aws_iam_role_policy_attachment.infrastructure_iam_role_ebs_policy,
    aws_vpc_security_group_ingress_rule.this,
    aws_vpc_security_group_egress_rule.this,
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

#### fargate

ex-fargate · module.ecs_service.aws_ecs_task_definition.this[0]

##### 設定

**container_definitions**
**1**
**cpu**
512
**dependsOn**
**condition**
START
**containerName**
fluent-bit
**essential**
true
**image**
public.ecr.aws/aws-containers/ecsdemo-frontend:776fd50
**interactive**
false
**linuxParameters**
**capabilities**
**drop**
NET_RAW
**initProcessEnabled**
true
**logConfiguration**
**logDriver**
awsfirelens
**options**
**Name**
stdout
**log-driver-buffer-limit**
2097152
**memory**
1024
**memoryReservation**
100
**name**
ecsdemo-frontend
**portMappings**
**containerPort**
3000
**hostPort**
3000
**name**
ecsdemo-frontend
**protocol**
tcp
**privileged**
false
**pseudoTerminal**
false
**readonlyRootFilesystem**
false
**restartPolicy**
**enabled**
true
**ignoredExitCodes**
1
**restartAttemptPeriod**
60
**startTimeout**
30
**stopTimeout**
120
**versionConsistency**
disabled
**volumesFrom**
**readOnly**
false
**sourceContainer**
fluent-bit
**2**
**cpu**
512
**essential**
true
**firelensConfiguration**
**type**
fluentbit
**image**
public.ecr.aws/aws-observability/aws-for-fluent-bit:stable
**interactive**
false
**linuxParameters**
**initProcessEnabled**
true
**logConfiguration**
**logDriver**
awslogs
**options**
**awslogs-group**
/aws/ecs/ex-fargate/fluent-bit
**awslogs-region**
eu-west-1
**awslogs-stream-prefix**
ecs
**memory**
1024
**memoryReservation**
50
**name**
fluent-bit
**privileged**
false
**pseudoTerminal**
false
**readonlyRootFilesystem**
true
**restartPolicy**
**enabled**
true
**startTimeout**
30
**stopTimeout**
120
**user**
0
**versionConsistency**
disabled
**cpu**
1024
**enable_fault_injection**
var.enable_fault_injection（未確定）
**execution_role_arn**
aws_iam_role.task_exec[0].arn, aws_iam_role.task_exec, var.task_exec_iam_role_arn（未確定）
**family**
ex-fargate
**memory**
4096
**network_mode**
awsvpc
**region**
eu-west-1
**requires_compatibilities**
FARGATE
**runtime_platform**
**cpu_architecture**
X86_64
**operating_system_family**
LINUX
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs
**task_role_arn**
aws_iam_role.tasks[0].arn, aws_iam_role.tasks, var.tasks_iam_role_arn（未確定）

##### つながり

###### 出力（1 件）

- ECS Service fargate タスク定義 成果物

###### 関連（3 件）

- cloudwatch_log_group /aws/ecs/ex-fargate/fluent-bit
- region eu-west-1
- region eu-west-1

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_service.aws_ecs_task_definition.this[0] ../../modules/service/main.tf:943

```
resource "aws_ecs_task_definition" "this" {
  count = local.create_task_definition ? 1 : 0

  region = var.region

  # Convert map of maps to array of maps before JSON encoding
  container_definitions  = jsonencode([for k, v in module.container_definition : v.container_definition])
  cpu                    = var.cpu
  enable_fault_injection = var.enable_fault_injection

  dynamic "ephemeral_storage" {
    for_each = var.ephemeral_storage != null ? [var.ephemeral_storage] : []

    content {
      size_in_gib = ephemeral_storage.value.size_in_gib
    }
  }

  execution_role_arn = try(aws_iam_role.task_exec[0].arn, var.task_exec_iam_role_arn)
  family             = coalesce(var.family, var.name)

  ipc_mode     = var.ipc_mode
  memory       = var.memory
  network_mode = var.network_mode
  pid_mode     = var.pid_mode

  dynamic "placement_constraints" {
    for_each = var.task_definition_placement_constraints != null ? var.task_definition_placement_constraints : {}

    content {
      expression = placement_constraints.value.expression
      type       = placement_constraints.value.type
    }
  }

  dynamic "proxy_configuration" {
    for_each = var.proxy_configuration != null ? [var.proxy_configuration] : []

    content {
      container_name = proxy_configuration.value.container_name
      properties     = proxy_configuration.value.properties
      type           = proxy_configuration.value.type
    }
  }

  requires_compatibilities = var.requires_compatibilities

  dynamic "runtime_platform" {
    for_each = var.runtime_platform != null ? [var.runtime_platform] : []

    content {
      cpu_architecture        = runtime_platform.value.cpu_architecture
      operating_system_family = runtime_platform.value.operating_system_family
    }
  }

  skip_destroy  = var.skip_destroy
  task_role_arn = try(aws_iam_role.tasks[0].arn, var.tasks_iam_role_arn)
  track_latest  = var.track_latest

  dynamic "volume" {
    for_each = var.volume != null ? var.volume : {}

    content {
      configure_at_launch = volume.value.configure_at_launch

      dynamic "docker_volume_configuration" {
        for_each = volume.value.docker_volume_configuration != null ? [volume.value.docker_volume_configuration] : []

        content {
          autoprovision = docker_volume_configuration.value.autoprovision
          driver        = docker_volume_configuration.value.driver
          driver_opts   = docker_volume_configuration.value.driver_opts
          labels        = docker_volume_configuration.value.labels
          scope         = docker_volume_configuration.value.scope
        }
      }

      dynamic "efs_volume_configuration" {
        for_each = volume.value.efs_volume_configuration != null ? [volume.value.efs_volume_configuration] : []

        content {
          dynamic "authorization_config" {
            for_each = efs_volume_configuration.value.authorization_config != null ? [efs_volume_configuration.value.authorization_config] : []

            content {
              access_point_id = authorization_config.value.access_point_id
              iam             = authorization_config.value.iam
            }
          }

          file_system_id          = efs_volume_configuration.value.file_system_id
          root_directory          = efs_volume_configuration.value.root_directory
          transit_encryption      = efs_volume_configuration.value.transit_encryption
          transit_encryption_port = efs_volume_configuration.value.transit_encryption_port
        }
      }

      dynamic "fsx_windows_file_server_volume_configuration" {
        for_each = volume.value.fsx_windows_file_server_volume_configuration != null ? [volume.value.fsx_windows_file_server_volume_configuration] : []

        content {
          dynamic "authorization_config" {
            for_each = fsx_windows_file_server_volume_configuration.value.authorization_config != null ? [fsx_windows_file_server_volume_configuration.value.authorization_config] : []

            content {
              credentials_parameter = authorization_config.value.credentials_parameter
              domain                = authorization_config.value.domain
            }
          }

          file_system_id = fsx_windows_file_server_volume_configuration.value.file_system_id
          root_directory = fsx_windows_file_server_volume_configuration.value.root_directory
        }
      }

      dynamic "s3files_volume_configuration" {
        for_each = volume.value.s3files_volume_configuration != null ? [volume.value.s3files_volume_configuration] : []

        content {
          file_system_arn  = s3files_volume_configuration.value.file_system_arn
          root_directory   = s3files_volume_configuration.value.root_directory
          access_point_arn = s3files_volume_configuration.value.access_point_arn
        }
      }

      host_path = volume.value.host_path
      name      = coalesce(volume.value.name, volume.key)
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

ECS タスク定義

#### fargate-standalone

ex-fargate-standalone · module.ecs_task_definition.aws_ecs_task_definition.this[0]

##### 問題（1 件）

- ▲ 無制限の権限（ecr:GetDownloadUrlForLayer/GetAuthorizationToken/BatchGetImage ほか 1 件, logs:PutLogEvents/CreateLogStream）（broad-permission）

##### 設定

**container_definitions**
**command**
echo hello world
**entryPoint**
/usr/bin/sh, -c
**image**
public.ecr.aws/amazonlinux/amazonlinux:2023-minimal
**interactive**
false
**linuxParameters**
**initProcessEnabled**
false
**logConfiguration**
**logDriver**
awslogs
**options**
**awslogs-group**
/aws/ecs/ex-fargate-standalone/al2023
**awslogs-region**
eu-west-1
**awslogs-stream-prefix**
ecs
**mountPoints**
**containerPath**
/var/www/ex-vol
**sourceVolume**
ex-vol
**name**
al2023
**privileged**
false
**pseudoTerminal**
false
**readonlyRootFilesystem**
true
**restartPolicy**
**enabled**
true
**startTimeout**
30
**stopTimeout**
120
**versionConsistency**
disabled
**cpu**
1024
**enable_fault_injection**
var.enable_fault_injection（未確定）
**execution_role_arn**
aws_iam_role.task_exec[0].arn, aws_iam_role.task_exec, var.task_exec_iam_role_arn（未確定）
**family**
ex-fargate-standalone
**memory**
2048
**network_mode**
awsvpc
**region**
eu-west-1
**requires_compatibilities**
FARGATE
**runtime_platform**
**cpu_architecture**
ARM64
**operating_system_family**
LINUX
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs
**task_role_arn**
aws_iam_role.tasks[0].arn, aws_iam_role.tasks, var.tasks_iam_role_arn（未確定）
**volume**
**name**
ex-vol

##### つながり

###### 出力（2 件）

- IAM Role fargate (ecs_task_definition / task_exec) 実行ロール 権限の利用
- IAM Role fargate (ecs_task_definition / tasks) タスクロール 権限の利用

###### 関連（2 件）

- cloudwatch_log_group /aws/ecs/ex-fargate-standalone/al2023
- region eu-west-1

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_task_definition.aws_ecs_task_definition.this[0] ../../modules/service/main.tf:943

```
resource "aws_ecs_task_definition" "this" {
  count = local.create_task_definition ? 1 : 0

  region = var.region

  # Convert map of maps to array of maps before JSON encoding
  container_definitions  = jsonencode([for k, v in module.container_definition : v.container_definition])
  cpu                    = var.cpu
  enable_fault_injection = var.enable_fault_injection

  dynamic "ephemeral_storage" {
    for_each = var.ephemeral_storage != null ? [var.ephemeral_storage] : []

    content {
      size_in_gib = ephemeral_storage.value.size_in_gib
    }
  }

  execution_role_arn = try(aws_iam_role.task_exec[0].arn, var.task_exec_iam_role_arn)
  family             = coalesce(var.family, var.name)

  ipc_mode     = var.ipc_mode
  memory       = var.memory
  network_mode = var.network_mode
  pid_mode     = var.pid_mode

  dynamic "placement_constraints" {
    for_each = var.task_definition_placement_constraints != null ? var.task_definition_placement_constraints : {}

    content {
      expression = placement_constraints.value.expression
      type       = placement_constraints.value.type
    }
  }

  dynamic "proxy_configuration" {
    for_each = var.proxy_configuration != null ? [var.proxy_configuration] : []

    content {
      container_name = proxy_configuration.value.container_name
      properties     = proxy_configuration.value.properties
      type           = proxy_configuration.value.type
    }
  }

  requires_compatibilities = var.requires_compatibilities

  dynamic "runtime_platform" {
    for_each = var.runtime_platform != null ? [var.runtime_platform] : []

    content {
      cpu_architecture        = runtime_platform.value.cpu_architecture
      operating_system_family = runtime_platform.value.operating_system_family
    }
  }

  skip_destroy  = var.skip_destroy
  task_role_arn = try(aws_iam_role.tasks[0].arn, var.tasks_iam_role_arn)
  track_latest  = var.track_latest

  dynamic "volume" {
    for_each = var.volume != null ? var.volume : {}

    content {
      configure_at_launch = volume.value.configure_at_launch

      dynamic "docker_volume_configuration" {
        for_each = volume.value.docker_volume_configuration != null ? [volume.value.docker_volume_configuration] : []

        content {
          autoprovision = docker_volume_configuration.value.autoprovision
          driver        = docker_volume_configuration.value.driver
          driver_opts   = docker_volume_configuration.value.driver_opts
          labels        = docker_volume_configuration.value.labels
          scope         = docker_volume_configuration.value.scope
        }
      }

      dynamic "efs_volume_configuration" {
        for_each = volume.value.efs_volume_configuration != null ? [volume.value.efs_volume_configuration] : []

        content {
          dynamic "authorization_config" {
            for_each = efs_volume_configuration.value.authorization_config != null ? [efs_volume_configuration.value.authorization_config] : []

            content {
              access_point_id = authorization_config.value.access_point_id
              iam             = authorization_config.value.iam
            }
          }

          file_system_id          = efs_volume_configuration.value.file_system_id
          root_directory          = efs_volume_configuration.value.root_directory
          transit_encryption      = efs_volume_configuration.value.transit_encryption
          transit_encryption_port = efs_volume_configuration.value.transit_encryption_port
        }
      }

      dynamic "fsx_windows_file_server_volume_configuration" {
        for_each = volume.value.fsx_windows_file_server_volume_configuration != null ? [volume.value.fsx_windows_file_server_volume_configuration] : []

        content {
          dynamic "authorization_config" {
            for_each = fsx_windows_file_server_volume_configuration.value.authorization_config != null ? [fsx_windows_file_server_volume_configuration.value.authorization_config] : []

            content {
              credentials_parameter = authorization_config.value.credentials_parameter
              domain                = authorization_config.value.domain
            }
          }

          file_system_id = fsx_windows_file_server_volume_configuration.value.file_system_id
          root_directory = fsx_windows_file_server_volume_configuration.value.root_directory
        }
      }

      dynamic "s3files_volume_configuration" {
        for_each = volume.value.s3files_volume_configuration != null ? [volume.value.s3files_volume_configuration] : []

        content {
          file_system_arn  = s3files_volume_configuration.value.file_system_arn
          root_directory   = s3files_volume_configuration.value.root_directory
          access_point_arn = s3files_volume_configuration.value.access_point_arn
        }
      }

      host_path = volume.value.host_path
      name      = coalesce(volume.value.name, volume.key)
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

Internet Gateway

#### fargate

ex-fargate · module.vpc.aws_internet_gateway.this[0]

##### 設定

**region**
eu-west-1
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs
**vpc_id**
local.vpc_id（未確定）

##### つながり

###### 入力（2 件）

- NAT Gateway fargate 0.0.0.0/0 ネットワーク
- Internet Internet ネットワーク

###### 出力（1 件）

- ALB fargate tcp/80 ネットワーク

###### 関連（1 件）

- route public_internet_gateway[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_internet_gateway.this[0] vpc/main.tf:1160

```
resource "aws_internet_gateway" "this" {
  count = local.create_public_subnets && var.create_igw ? 1 : 0

  region = var.region

  vpc_id = local.vpc_id

  tags = merge(
    { "Name" = var.name },
    var.tags,
    var.igw_tags,
  )
}
```

---

NAT Gateway

#### fargate

eu-west-1a（単一 AZ）
ex-fargate · module.vpc.aws_nat_gateway.this[0]

##### 設定

**配置サブネット**
ex-fargate
**AZ**
eu-west-1a
**接続タイプ**
public
**冗長性**
単一 AZ
全項目（7 件）
**allocation_id**
local.nat_gateway_ips, var.single_nat_gateway, count.index（未確定）
**connectivity_type**
public
**region**
eu-west-1
**subnet_id**
aws_subnet.public, var.single_nat_gateway, count.index（未確定）
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs

##### つながり

###### 入力（1 件）

- Private subnet NAT 0.0.0.0/0 ネットワーク

###### 出力（1 件）

- Internet Gateway fargate 0.0.0.0/0 ネットワーク

###### 関連（4 件）

- eip ex-fargate
- subnet ex-fargate
- availability_zones available
- route private_nat_gateway[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_nat_gateway.this[0] vpc/main.tf:1231

```
resource "aws_nat_gateway" "this" {
  count = local.create_vpc && var.enable_nat_gateway ? local.nat_gateway_count : 0

  region = var.region

  allocation_id = element(
    local.nat_gateway_ips,
    var.single_nat_gateway ? 0 : count.index,
  )
  subnet_id = element(
    aws_subnet.public[*].id,
    var.single_nat_gateway ? 0 : count.index,
  )

  tags = merge(
    {
      "Name" = try(
        var.nat_gateway_names[var.single_nat_gateway ? 0 : count.index],
        format(
          "${var.name}-%s",
          element(var.azs, var.single_nat_gateway ? 0 : count.index),
        )
      )
    },
    var.tags,
    var.nat_gateway_tags,
  )

  depends_on = [aws_internet_gateway.this]
}
```

---

VPC

#### fargate

10.0.0.0/16
ex-fargate · module.vpc.aws_vpc.this[0]

##### 設定

**CIDR**
10.0.0.0/16
**DNS ホスト名**
有効
**DNS 解決**
有効
全項目（11 件）
**cidr_block**
10.0.0.0/16
**enable_dns_hostnames**
true
**enable_dns_support**
true
**enable_network_address_usage_metrics**
var.enable_network_address_usage_metrics（未確定）
**instance_tenancy**
default
**ipv6_cidr_block**
var.ipv6_cidr（未確定）
**ipv6_cidr_block_network_border_group**
var.ipv6_cidr_block_network_border_group（未確定）
**region**
eu-west-1
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs

##### つながり

###### 関連（15 件）

- lb_target_group ex-fargate
- lb_target_group ex-fargate
- security_group ex-fargate
- vpc_security_group_egress_rule ex-fargate-all
- default_network_acl ex-fargate
- route_table ex-fargate
- default_security_group ex-fargate
- route_table ex-fargate
- route_table ex-fargate
- subnet ex-fargate
- subnet ex-fargate
- subnet ex-fargate
- subnet ex-fargate
- subnet ex-fargate
- subnet ex-fargate

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.vpc.aws_vpc.this[0] vpc/main.tf:28

```
resource "aws_vpc" "this" {
  count = local.create_vpc ? 1 : 0

  region = var.region

  cidr_block          = var.use_ipam_pool ? null : var.cidr
  ipv4_ipam_pool_id   = var.ipv4_ipam_pool_id
  ipv4_netmask_length = var.ipv4_netmask_length

  assign_generated_ipv6_cidr_block     = var.enable_ipv6 && !var.use_ipam_pool ? true : null
  ipv6_cidr_block                      = var.ipv6_cidr
  ipv6_ipam_pool_id                    = var.ipv6_ipam_pool_id
  ipv6_netmask_length                  = var.ipv6_netmask_length
  ipv6_cidr_block_network_border_group = var.ipv6_cidr_block_network_border_group

  instance_tenancy                     = var.instance_tenancy
  enable_dns_hostnames                 = var.enable_dns_hostnames
  enable_dns_support                   = var.enable_dns_support
  enable_network_address_usage_metrics = var.enable_network_address_usage_metrics

  tags = merge(
    { "Name" = var.name },
    var.tags,
    var.vpc_tags,
  )
}
```

---

IAM Role

#### fargate (ecs_service / infrastructure_iam_role)

trust: ecs
ex-fargate · module.ecs_service.aws_iam_role.infrastructure_iam_role[0]

##### 設定

**信頼する相手**
ecs.amazonaws.com
**マネージドポリシー**
arn:aws:iam::aws:policy/AmazonECSInfrastructureRolePolicyForLoadBalancers
**最大セッション**
1時間
全項目（13 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Effect**
Allow
**Principal**
**Service**
ecs.amazonaws.com
**Sid**
ECSServiceAssumeRole
**Version**
2012-10-17
**description**
Amazon ECS infrastructure IAM role that is used to manage your infrastructure
**max_session_duration**
3600
**name**
var.infrastructure_iam_role_use_name_prefix, local.infrastructure_iam_role_name（未確定）
**name_prefix**
ex-fargate-infra-
**path**
/
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs

##### つながり

###### 出力（1 件）

- 定義済みの権限 AmazonECSInfrastructureRolePolicyForLoadBalancers 定義済みの権限

###### 関連（2 件）

- iam_policy_document infrastructure_iam_role[0]
- iam_role_policy_attachment infrastructure_iam_role_load_balancer_policy[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_service.aws_iam_role.infrastructure_iam_role[0] ../../modules/service/main.tf:2007

```
resource "aws_iam_role" "infrastructure_iam_role" {
  count = local.create_infrastructure_iam_role ? 1 : 0

  name        = var.infrastructure_iam_role_use_name_prefix ? null : local.infrastructure_iam_role_name
  name_prefix = var.infrastructure_iam_role_use_name_prefix ? "${local.infrastructure_iam_role_name}-" : null
  path        = var.infrastructure_iam_role_path
  description = coalesce(var.infrastructure_iam_role_description, "Amazon ECS infrastructure IAM role that is used to manage your infrastructure")

  assume_role_policy    = data.aws_iam_policy_document.infrastructure_iam_role[0].json
  permissions_boundary  = var.infrastructure_iam_role_permissions_boundary
  force_detach_policies = true

  tags = merge(var.tags, var.infrastructure_iam_role_tags)
}
```

---

IAM Role

#### fargate (ecs_service / task_exec)

trust: ecs-tasks
ex-fargate · module.ecs_service.aws_iam_role.task_exec[0]

##### 設定

**信頼する相手**
ecs-tasks.amazonaws.com
**マネージドポリシー**
module.ecs_service.aws_iam_policy.task_exec[0]
**最大セッション**
1時間
全項目（13 件）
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
Task execution role for ex-fargate-task-exec
**max_session_duration**
3600
**name**
var.task_exec_iam_role_use_name_prefix, local.task_exec_iam_role_name（未確定）
**name_prefix**
ex-fargate-task-exec-
**path**
/
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs

##### つながり

###### 入力（1 件）

- ECS Service fargate タスク実行ロール 権限の利用

###### 出力（1 件）

- ECR すべての ECR ecr:GetDownloadUrlForLayer/BatchGetImage/BatchCheckLayerAvailability 全リソース許可

###### 関連（3 件）

- iam_policy_document task_exec_assume[0]
- ECS タスク定義 ex-fargate
- iam_role_policy_attachment task_exec[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_service.aws_iam_role.task_exec[0] ../../modules/service/main.tf:1113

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

#### fargate (ecs_service / tasks)

trust: ecs-tasks
ex-fargate · module.ecs_service.aws_iam_role.tasks[0]

##### 設定

**信頼する相手**
ecs-tasks.amazonaws.com
**マネージドポリシー**
module.ecs_service.aws_iam_policy.tasks[0]
**最大セッション**
1時間
全項目（15 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Condition**
**ArnLike**
**aws:SourceArn**
arn:aws:ecs:eu-west-1:123456789012:*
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
**description**
IAM role for ECS tasks in Service ex-fargate
**max_session_duration**
3600
**name**
var.tasks_iam_role_use_name_prefix, local.tasks_iam_role_name（未確定）
**name_prefix**
ex-fargate-tasks-
**path**
/
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs

##### つながり

###### 入力（1 件）

- ECS Service fargate タスクロール 権限の利用

###### 出力（1 件）

- Systems Manager の接続 すべての Systems Manager の接続 ssmmessages:OpenDataChannel/OpenControlChannel/CreateDataChannel ほか 1 件 全リソース許可

###### 関連（3 件）

- iam_policy_document tasks_assume[0]
- ECS タスク定義 ex-fargate
- iam_role_policy_attachment tasks_internal[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_service.aws_iam_role.tasks[0] ../../modules/service/main.tf:1278

```
resource "aws_iam_role" "tasks" {
  count = local.create_tasks_iam_role ? 1 : 0

  name        = var.tasks_iam_role_use_name_prefix ? null : local.tasks_iam_role_name
  name_prefix = var.tasks_iam_role_use_name_prefix ? "${local.tasks_iam_role_name}-" : null
  path        = var.tasks_iam_role_path
  description = try(coalesce(var.tasks_iam_role_description, (var.disable_v7_default_name_description ? null : "IAM role for ECS tasks in Service ${var.name}")), null)

  assume_role_policy    = data.aws_iam_policy_document.tasks_assume[0].json
  max_session_duration  = var.tasks_iam_role_max_session_duration
  permissions_boundary  = var.tasks_iam_role_permissions_boundary
  force_detach_policies = true

  tags = merge(var.tags, var.tasks_iam_role_tags)
}
```

---

IAM Role

#### fargate (ecs_task_definition / task_exec)

trust: ecs-tasks
ex-fargate · module.ecs_task_definition.aws_iam_role.task_exec[0]

##### 設定

**信頼する相手**
ecs-tasks.amazonaws.com
**マネージドポリシー**
module.ecs_task_definition.aws_iam_policy.task_exec[0]
**最大セッション**
1時間
全項目（13 件）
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
Task execution role for ex-fargate-standalone-task-exec
**max_session_duration**
3600
**name**
var.task_exec_iam_role_use_name_prefix, local.task_exec_iam_role_name（未確定）
**name_prefix**
ex-fargate-standalone-task-exec-
**path**
/
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs

##### つながり

###### 入力（1 件）

- ECS タスク定義 fargate-standalone 実行ロール 権限の利用

###### 出力（1 件）

- ECR すべての ECR ecr:GetDownloadUrlForLayer/BatchGetImage/BatchCheckLayerAvailability 全リソース許可

###### 関連（2 件）

- iam_policy_document task_exec_assume[0]
- iam_role_policy_attachment task_exec[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_task_definition.aws_iam_role.task_exec[0] ../../modules/service/main.tf:1113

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

#### fargate (ecs_task_definition / tasks)

trust: ecs-tasks
ex-fargate · module.ecs_task_definition.aws_iam_role.tasks[0]

##### 設定

**信頼する相手**
ecs-tasks.amazonaws.com
**最大セッション**
1時間
全項目（15 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Condition**
**ArnLike**
**aws:SourceArn**
arn:aws:ecs:eu-west-1:123456789012:*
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
**description**
IAM role for ECS tasks in Service ex-fargate-standalone
**max_session_duration**
3600
**name**
var.tasks_iam_role_use_name_prefix, local.tasks_iam_role_name（未確定）
**name_prefix**
ex-fargate-standalone-tasks-
**path**
/
**tags**
**Example**
ex-fargate
**Name**
ex-fargate
**Repository**
https://github.com/terraform-aws-modules/terraform-aws-ecs

##### つながり

###### 入力（1 件）

- ECS タスク定義 fargate-standalone タスクロール 権限の利用

###### 関連（1 件）

- iam_policy_document tasks_assume[0]

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
module.ecs_task_definition.aws_iam_role.tasks[0] ../../modules/service/main.tf:1278

```
resource "aws_iam_role" "tasks" {
  count = local.create_tasks_iam_role ? 1 : 0

  name        = var.tasks_iam_role_use_name_prefix ? null : local.tasks_iam_role_name
  name_prefix = var.tasks_iam_role_use_name_prefix ? "${local.tasks_iam_role_name}-" : null
  path        = var.tasks_iam_role_path
  description = try(coalesce(var.tasks_iam_role_description, (var.disable_v7_default_name_description ? null : "IAM role for ECS tasks in Service ${var.name}")), null)

  assume_role_policy    = data.aws_iam_policy_document.tasks_assume[0].json
  max_session_duration  = var.tasks_iam_role_max_session_duration
  permissions_boundary  = var.tasks_iam_role_permissions_boundary
  force_detach_policies = true

  tags = merge(var.tags, var.tasks_iam_role_tags)
}
```
