// 配線の読み方を個別に持たず、書かれた参照から読むサービスの種類（AWS）。行の形は catalog.mjs と同じ。
//   SERVICE_NODES : 図にノードとして出す種類。role を持てる（catalog.mjs の役割）
//   PART_TYPES    : 本体の設定の一部で、ノードにしない種類。詳細パネルの関連リソースに出る
//   CONNECTIONS   : 別のリソースに書かれた配線（links.mjs の tableFlows の表）
//
// 分け方は「単独でサービスの実体として語れるか」だけで決める。association、attachment、rule、policy、stage、method、
// version、subscription のように本体があって初めて意味を持つものは部品。
// 置き場所は placementOf がサブネットや SG を指す属性から読むので、サブネットグループ経由のものだけ placement を書く。
// サブネットや SG を値として持つだけで、そこに置かれるわけではない種類は placement を空にする（パラメータやスタックの入力）。
//
// 行の属性（catalog.mjs に無いもの）:
//   global : どのリージョンにも属さない

// デプロイのときだけ使うもの
const DELIVERY = Object.freeze({ role: 'delivery', offPath: true });
// 監視・統制・費用など、実行時のリクエストが通らないもの
const OFF_PATH = Object.freeze({ offPath: true });
const OFF_PATH_GLOBAL = Object.freeze({ offPath: true, global: true });
// インターネットからの通信を受けるもの。公開の読み方は exposure.mjs
const ENTRY = Object.freeze({ role: 'entry' });
// 権限ではなく、ネットワークで届くかどうかで使うもの
const NETWORK_ONLY = Object.freeze({ networkOnly: true });

const groupPlacement = (attr, group, sgs) => ({ networkOnly: true, placement: { subnetGroup: [attr, group], sgs: [sgs] } });

export const SERVICE_NODES = Object.freeze({
  // 入口とネットワーク
  aws_elb: { ...ENTRY, networkOnly: true },
  aws_amplify_app: ENTRY,
  aws_apprunner_service: ENTRY,
  aws_appsync_api: ENTRY,
  aws_appsync_graphql_api: ENTRY,
  aws_lightsail_distribution: ENTRY,
  aws_lightsail_lb: ENTRY,
  aws_transfer_server: ENTRY,
  aws_verifiedaccess_endpoint: ENTRY,
  aws_verifiedaccess_instance: {},
  aws_egress_only_internet_gateway: {},
  aws_ec2_carrier_gateway: {},
  aws_dx_connection: {},
  aws_networkfirewall_firewall: {},
  aws_route53_resolver_endpoint: {},
  aws_vpc_endpoint_service: {},
  aws_vpclattice_resource_gateway: {},
  aws_vpclattice_service: {},
  aws_vpclattice_service_network: {},
  aws_appmesh_mesh: {},
  aws_appmesh_virtual_gateway: {},
  aws_appmesh_virtual_node: {},
  aws_appmesh_virtual_router: {},
  aws_appmesh_virtual_service: {},
  aws_waf_web_acl: { global: true },
  aws_wafregional_web_acl: {},

  // 処理
  aws_autoscaling_group: {},
  aws_ec2_fleet: {},
  aws_spot_fleet_request: {},
  aws_spot_instance_request: {},
  aws_lightsail_instance: {},
  aws_lightsail_container_service: {},
  aws_eks_fargate_profile: {},
  aws_elastic_beanstalk_environment: {},
  aws_emr_studio: {},
  aws_emrcontainers_virtual_cluster: {},
  aws_emrserverless_application: {},
  aws_gamelift_fleet: {},
  aws_appstream_fleet: {},
  aws_appstream_stack: {},
  aws_workspaces_workspace: {},
  aws_workspacesweb_portal: {},
  aws_kinesis_analytics_application: {},
  aws_kinesisanalyticsv2_application: {},
  aws_dms_replication_instance: groupPlacement('replication_subnet_group_id', 'aws_dms_replication_subnet_group', 'vpc_security_group_ids'),
  aws_dms_replication_task: {},
  aws_datasync_task: {},
  aws_elastictranscoder_pipeline: {},
  aws_media_convert_queue: {},
  aws_media_package_channel: {},
  aws_medialive_channel: {},
  aws_cleanrooms_collaboration: {},
  aws_datazone_domain: {},
  aws_finspace_kx_cluster: {},
  aws_finspace_kx_environment: {},

  // 機械学習・AI
  aws_bedrock_custom_model: {},
  aws_bedrockagent_agent: {},
  aws_bedrockagent_flow: {},
  aws_bedrockagent_knowledge_base: {},
  aws_bedrockagentcore_agent_runtime: {},
  aws_bedrockagentcore_browser: {},
  aws_bedrockagentcore_code_interpreter: {},
  aws_bedrockagentcore_gateway: {},
  aws_bedrockagentcore_memory: {},
  aws_comprehend_document_classifier: {},
  aws_lex_bot: {},
  aws_lexv2models_bot: {},
  aws_qbusiness_application: {},
  aws_rekognition_collection: {},
  aws_sagemaker_domain: {},
  aws_sagemaker_endpoint: {},
  aws_sagemaker_feature_group: {},
  aws_sagemaker_model: {},
  aws_sagemaker_notebook_instance: {},
  aws_sagemaker_pipeline: {},

  // データベース
  aws_athena_database: {},
  aws_cloudsearch_domain: {},
  aws_dax_cluster: groupPlacement('subnet_group_name', 'aws_dax_subnet_group', 'security_group_ids'),
  aws_docdb_cluster: groupPlacement('db_subnet_group_name', 'aws_docdb_subnet_group', 'vpc_security_group_ids'),
  aws_docdbelastic_cluster: NETWORK_ONLY,
  aws_dsql_cluster: {},
  aws_dynamodb_global_table: {},
  aws_elasticache_serverless_cache: NETWORK_ONLY,
  aws_elasticsearch_domain: {},
  aws_finspace_kx_database: {},
  aws_glue_catalog_database: {},
  aws_kendra_index: {},
  aws_keyspaces_keyspace: {},
  aws_lightsail_database: NETWORK_ONLY,
  aws_memorydb_cluster: groupPlacement('subnet_group_name', 'aws_memorydb_subnet_group', 'security_group_ids'),
  aws_neptune_cluster: groupPlacement('neptune_subnet_group_name', 'aws_neptune_subnet_group', 'vpc_security_group_ids'),
  aws_neptunegraph_graph: {},
  aws_opensearchserverless_collection: {},
  aws_qldb_ledger: {},
  aws_timestreaminfluxdb_db_instance: NETWORK_ONLY,
  aws_timestreamwrite_database: {},

  // ストレージ
  aws_ebs_volume: {},
  aws_fsx_lustre_file_system: NETWORK_ONLY,
  aws_fsx_ontap_file_system: NETWORK_ONLY,
  aws_fsx_openzfs_file_system: NETWORK_ONLY,
  aws_fsx_windows_file_system: NETWORK_ONLY,
  aws_glacier_vault: {},
  aws_lightsail_bucket: {},
  aws_media_store_container: {},
  aws_s3_directory_bucket: {},
  aws_s3control_multi_region_access_point: { global: true },
  aws_s3tables_table_bucket: {},
  aws_s3vectors_vector_bucket: {},
  aws_storagegateway_gateway: {},

  // メッセージング・連携
  aws_appflow_flow: {},
  aws_chime_voice_connector: {},
  aws_connect_instance: {},
  aws_datapipeline_pipeline: {},
  aws_glue_workflow: {},
  aws_iot_thing: {},
  aws_iot_topic_rule: {},
  aws_kinesis_video_stream: {},
  aws_mq_broker: NETWORK_ONLY,
  aws_msk_serverless_cluster: {},
  aws_mskconnect_connector: {},
  aws_osis_pipeline: {},
  aws_pinpoint_app: {},
  aws_pinpointsmsvoicev2_phone_number: {},
  aws_ses_domain_identity: {},
  aws_ses_email_identity: {},
  aws_sesv2_email_identity: {},
  aws_workmail_organization: {},

  // セキュリティ
  aws_cloudhsm_v2_cluster: {},
  aws_cognito_identity_pool: {},
  aws_directory_service_directory: {},
  aws_iam_group: { role: 'identity', global: true },
  aws_iam_user: { role: 'identity', global: true },
  aws_paymentcryptography_key: {},
  aws_verifiedpermissions_policy_store: {},

  // デプロイ
  aws_cloud9_environment_ec2: DELIVERY,
  aws_cloudformation_stack: { ...DELIVERY, placement: {} },
  aws_cloudformation_stack_set: { ...DELIVERY, placement: {} },
  aws_codeartifact_domain: DELIVERY,
  aws_codeartifact_repository: DELIVERY,
  aws_codecommit_repository: DELIVERY,
  aws_codedeploy_app: DELIVERY,
  aws_devicefarm_project: DELIVERY,
  aws_ecrpublic_repository: DELIVERY,
  aws_imagebuilder_image_pipeline: DELIVERY,
  aws_serverlessapplicationrepository_cloudformation_stack: DELIVERY,
  aws_signer_signing_profile: DELIVERY,

  // 運用: 監視
  aws_cloudwatch_composite_alarm: OFF_PATH,
  aws_cloudwatch_dashboard: OFF_PATH_GLOBAL,
  aws_cloudwatch_metric_alarm: OFF_PATH,
  aws_chatbot_slack_channel_configuration: OFF_PATH_GLOBAL,
  aws_devopsguru_resource_collection: OFF_PATH,
  aws_flow_log: { ...OFF_PATH, placement: {} },
  aws_grafana_workspace: OFF_PATH,
  aws_internetmonitor_monitor: OFF_PATH,
  aws_prometheus_scraper: OFF_PATH,
  aws_prometheus_workspace: OFF_PATH,
  aws_route53_health_check: OFF_PATH_GLOBAL,
  aws_rum_app_monitor: OFF_PATH,
  aws_ssmcontacts_contact: OFF_PATH,
  aws_ssmincidents_response_plan: OFF_PATH,
  aws_synthetics_canary: OFF_PATH,
  aws_xray_group: OFF_PATH,
  // 運用: バックアップ・復旧
  aws_backup_plan: OFF_PATH,
  aws_backup_vault: OFF_PATH,
  aws_drs_replication_configuration_template: OFF_PATH,
  // 運用: 構成管理
  aws_appconfig_application: OFF_PATH,
  aws_schemas_registry: OFF_PATH,
  aws_ssm_document: OFF_PATH,
  aws_ssm_maintenance_window: OFF_PATH,
  aws_ssm_parameter: { ...OFF_PATH, placement: {} },
  aws_ssm_patch_baseline: OFF_PATH,
  // 運用: 証明書
  aws_acm_certificate: OFF_PATH,
  aws_acmpca_certificate_authority: OFF_PATH,
  // 運用: 統制
  aws_accessanalyzer_analyzer: OFF_PATH,
  aws_cloudtrail: OFF_PATH,
  aws_config_configuration_recorder: OFF_PATH,
  aws_controltower_control: OFF_PATH,
  aws_detective_graph: OFF_PATH,
  aws_fms_policy: OFF_PATH,
  aws_guardduty_detector: OFF_PATH,
  aws_inspector2_enabler: OFF_PATH,
  aws_inspector_assessment_template: OFF_PATH,
  aws_licensemanager_license_configuration: OFF_PATH,
  aws_macie2_account: OFF_PATH,
  aws_organizations_account: OFF_PATH_GLOBAL,
  aws_organizations_organization: OFF_PATH_GLOBAL,
  aws_organizations_organizational_unit: OFF_PATH_GLOBAL,
  aws_ram_resource_share: OFF_PATH,
  aws_securityhub_account: OFF_PATH,
  aws_securitylake_data_lake: OFF_PATH,
  aws_servicecatalog_portfolio: OFF_PATH,
  aws_servicecatalog_product: OFF_PATH,
  aws_servicecatalogappregistry_application: OFF_PATH,
  aws_ssoadmin_permission_set: OFF_PATH_GLOBAL,
  // 運用: 費用
  aws_budgets_budget: OFF_PATH_GLOBAL,
  aws_ce_cost_category: OFF_PATH_GLOBAL,
  aws_cur_report_definition: OFF_PATH_GLOBAL,
});

export const PART_TYPES = Object.freeze(new Set([
  // 本体に付く設定。線にはせず、詳細パネルの関連リソースに出す
  'aws_apigatewayv2_api_mapping', 'aws_api_gateway_domain_name', 'aws_appautoscaling_policy', 'aws_cloudfront_function', 'aws_cloudfront_origin_access_control',
  'aws_codedeploy_deployment_group', 'aws_codestarnotifications_notification_rule', 'aws_db_parameter_group', 'aws_db_proxy_default_target_group', 'aws_db_proxy_endpoint',
  'aws_default_network_acl', 'aws_default_security_group', 'aws_ecr_lifecycle_policy', 'aws_ecr_repository_policy', 'aws_ecs_cluster_capacity_providers', 'aws_service_discovery_http_namespace',
  'aws_service_discovery_private_dns_namespace', 'aws_sesv2_email_identity_mail_from_attributes', 'aws_vpc_dhcp_options', 'aws_vpc_dhcp_options_association', 'aws_vpc_security_group_egress_rule', 'aws_vpc_security_group_rules_exclusive',
  // ネットワークの枠と、線の根拠になるもの
  'aws_subnet', 'aws_security_group', 'aws_security_group_rule', 'aws_network_acl', 'aws_network_acl_rule', 'aws_network_interface', 'aws_eip',
  'aws_route_table_association', 'aws_route53_record', 'aws_route53_resolver_rule', 'aws_vpc_peering_connection', 'aws_vpc_peering_connection_accepter',
  'aws_vpn_connection', 'aws_dx_gateway_association', 'aws_dx_gateway_association_proposal', 'aws_ec2_transit_gateway_vpc_attachment',
  'aws_lb_listener', 'aws_lb_target_group', 'aws_globalaccelerator_listener', 'aws_appmesh_gateway_route', 'aws_service_discovery_service',
  // API
  'aws_api_gateway_deployment', 'aws_api_gateway_integration', 'aws_api_gateway_method', 'aws_api_gateway_resource', 'aws_api_gateway_stage',
  'aws_apigatewayv2_integration', 'aws_apigatewayv2_route', 'aws_apigatewayv2_stage', 'aws_appsync_datasource', 'aws_appsync_function', 'aws_amplify_branch',
  // 処理
  'aws_ami', 'aws_launch_template', 'aws_appautoscaling_target', 'aws_ecs_cluster', 'aws_elastic_beanstalk_application', 'aws_gamelift_alias', 'aws_gamelift_build',
  'aws_elastictranscoder_preset', 'aws_sfn_activity', 'aws_dms_endpoint', 'aws_datasync_agent', 'aws_datasync_location_s3', 'aws_datazone_project',
  'aws_workspaces_directory', 'aws_workmail_user', 'aws_transfer_user', 'aws_quicksight_user',
  // 機械学習・AI
  'aws_bedrock_guardrail', 'aws_bedrock_provisioned_model_throughput', 'aws_lex_intent', 'aws_sagemaker_app', 'aws_sagemaker_model_package_group', 'aws_transcribe_vocabulary',
  // データとストレージ
  'aws_rds_cluster_instance', 'aws_glue_catalog_table', 'aws_keyspaces_table', 'aws_redshiftserverless_namespace', 'aws_ebs_snapshot', 'aws_efs_access_point', 'aws_efs_mount_target',
  'aws_s3_access_point', 'aws_s3_bucket_object', 'aws_s3_object', 'aws_storagegateway_nfs_file_share', 'aws_storagegateway_smb_file_share', 'aws_lakeformation_permissions', 'aws_lakeformation_resource',
  // メッセージング・連携
  'aws_cloudwatch_event_target', 'aws_glue_trigger', 'aws_iot_certificate', 'aws_iot_policy', 'aws_iot_thing_type', 'aws_mq_configuration', 'aws_scheduler_schedule_group',
  'aws_ses_configuration_set', 'aws_sesv2_configuration_set', 'aws_sns_platform_application', 'aws_sns_topic_subscription',
  // 権限とセキュリティ
  'aws_iam_openid_connect_provider', 'aws_iam_policy', 'aws_iam_policy_attachment', 'aws_iam_role_policy', 'aws_iam_role_policy_attachment', 'aws_kms_alias', 'aws_kms_grant',
  'aws_acm_certificate_validation', 'aws_cloudhsm_v2_hsm', 'aws_cognito_user_pool_client', 'aws_secretsmanager_secret_version', 'aws_shield_protection', 'aws_shield_protection_group',
  'aws_waf_rule', 'aws_waf_rule_group', 'aws_wafregional_rule_group', 'aws_wafv2_ip_set',
  // 運用
  'aws_backup_selection', 'aws_cloudwatch_log_group', 'aws_cloudwatch_log_destination', 'aws_cloudwatch_log_destination_policy', 'aws_cloudwatch_log_metric_filter', 'aws_cloudwatch_log_resource_policy',
  'aws_cloudwatch_log_stream', 'aws_cloudwatch_log_subscription_filter', 'aws_cloudwatch_query_definition', 'aws_codeconnections_connection', 'aws_codestarconnections_connection',
  'aws_config_config_rule', 'aws_fms_admin_account', 'aws_guardduty_member', 'aws_inspector_assessment_target', 'aws_ram_principal_association', 'aws_ram_resource_association',
  'aws_securityhub_standards_subscription', 'aws_ssm_association', 'aws_ssoadmin_account_assignment',
]));

// 向きが分かる配線。参照の線より優先する（同じ組の参照の線は引かない）。
// from / to は type のリソースの属性。'self' はそのリソース自身、'a>b' は a が指すリソースの b の属性（links.mjs）
const iotActions = ['dynamodb.table_name', 'dynamodbv2.put_item', 'firehose.delivery_stream_name', 'kinesis.stream_name', 'lambda.function_arn', 's3.bucket_name', 'sns.target_arn', 'sqs.queue_url', 'step_functions.state_machine_name'];
const appsyncSources = ['dynamodb_config.table_name', 'elasticsearch_config.endpoint', 'event_bridge_config.event_bus_arn', 'http_config.endpoint', 'lambda_config.function_arn', 'opensearchservice_config.endpoint', 'relational_database_config.http_endpoint_config'];

export const CONNECTIONS = Object.freeze([
  { type: 'aws_wafv2_web_acl_association', from: 'web_acl_arn', to: 'resource_arn', label: 'WAF' },
  { type: 'aws_cloudfront_distribution', from: 'web_acl_id', to: 'self', label: 'WAF' },
  { type: 'aws_apigatewayv2_authorizer', from: 'api_id', to: 'authorizer_uri', label: '認証' },
  { type: 'aws_api_gateway_authorizer', from: 'rest_api_id', to: 'authorizer_uri', label: '認証' },
  { type: 'aws_api_gateway_authorizer', from: 'rest_api_id', to: 'provider_arns', label: '認証' },
  ...appsyncSources.map((to) => ({ type: 'aws_appsync_datasource', from: 'api_id', to, label: 'データソース' })),
  ...iotActions.map((to) => ({ type: 'aws_iot_topic_rule', from: 'self', to, label: 'IoT ルール' })),
  { type: 'aws_cognito_user_pool', from: 'self', to: 'lambda_config.*', label: 'トリガー' },
  { type: 'aws_glue_crawler', from: 'self', to: 'database_name', label: 'カタログ' },
  { type: 'aws_glue_trigger', from: 'predicate.conditions', to: 'actions.job_name', label: 'トリガー' },
  { type: 'aws_elb', from: 'self', to: 'instances', label: 'ターゲット' },
  { type: 'aws_elb_attachment', from: 'elb', to: 'instance', label: 'ターゲット' },
  { type: 'aws_autoscaling_group', from: 'load_balancers', to: 'self', label: 'ターゲット' },
  { type: 'aws_autoscaling_attachment', from: 'elb', to: 'autoscaling_group_name', label: 'ターゲット' },
  { type: 'aws_volume_attachment', from: 'instance_id', to: 'volume_id', label: 'ボリューム' },
  { type: 'aws_eks_fargate_profile', from: 'cluster_name', to: 'self', label: 'Fargate プロファイル' },
  { type: 'aws_appmesh_gateway_route', from: 'virtual_gateway_name', to: 'spec.*', label: 'ゲートウェイルート' },
  { type: 'aws_appmesh_route', from: 'virtual_router_name', to: 'spec.*', label: 'ルート' },
  { type: 'aws_vpclattice_service_network_service_association', from: 'service_network_identifier', to: 'service_identifier', label: 'サービス' },
  { type: 'aws_kinesis_analytics_application', from: 'inputs.*', to: 'self', label: '入力' },
  { type: 'aws_kinesis_analytics_application', from: 'self', to: 'outputs.*', label: '出力' },
  { type: 'aws_datasync_task', from: 'source_location_arn>*', to: 'self', label: '転送元' },
  { type: 'aws_datasync_task', from: 'self', to: 'destination_location_arn>*', label: '転送先' },
  { type: 'aws_dms_replication_task', from: 'source_endpoint_arn>*', to: 'self', label: '移行元' },
  { type: 'aws_dms_replication_task', from: 'self', to: 'target_endpoint_arn>*', label: '移行先' },
  { type: 'aws_storagegateway_nfs_file_share', from: 'gateway_arn', to: 'location_arn', label: 'ファイル共有' },
  { type: 'aws_storagegateway_smb_file_share', from: 'gateway_arn', to: 'location_arn', label: 'ファイル共有' },
  { type: 'aws_sagemaker_endpoint', from: 'self', to: 'endpoint_config_name>production_variants.model_name', label: 'モデル' },
  { type: 'aws_bedrockagent_agent_knowledge_base_association', from: 'agent_id', to: 'knowledge_base_id', label: 'ナレッジベース' },
  { type: 'aws_bedrockagent_agent_action_group', from: 'agent_id', to: 'action_group_executor.lambda', label: 'アクション' },
]);
