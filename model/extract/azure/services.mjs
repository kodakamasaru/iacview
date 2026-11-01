// 種類の表（Azure）。一覧は model/fixtures/coverage/azure.txt。配線は書かれた参照から読む（links.mjs）。
// 分類の基準は「単独でサービスの実体として語れるか」。関連付け・規則・本体の中の入れ物は部品にする。
//   SERVICE_NODES : 図にノードとして出す種類
//     role       : 実体の分類（aws/catalog.mjs の役割と同じ語彙）
//     networkOnly: 権限ではなく、ネットワークで届くかどうかで使える相手
//     offPath    : 実行時にリクエストが通らないもの
//   PART_TYPES    : 本体の設定の一部で、ノードにしない種類。詳細パネルの関連リソースに出る
//   CONNECTIONS   : 別のリソースに書かれた配線（links.mjs の tableFlows の表）
//   EXCLUDED      : 一覧にあるが、どの版のプロバイダにも無い種類と、その理由

const nodes = (types, row = {}) => Object.fromEntries(types.map((type) => [type, row]));

export const SERVICE_NODES = Object.freeze({
  // ネットワーク
  azurerm_virtual_network: { role: 'network' },
  azurerm_nat_gateway: { role: 'nat' },
  ...nodes(['azurerm_lb', 'azurerm_application_gateway', 'azurerm_application_load_balancer'], { role: 'entry', networkOnly: true }),
  ...nodes(['azurerm_bastion_host', 'azurerm_firewall', 'azurerm_virtual_network_gateway', 'azurerm_vpn_gateway', 'azurerm_point_to_site_vpn_gateway'], { role: 'entry' }),
  ...nodes(['azurerm_frontdoor', 'azurerm_cdn_frontdoor_profile', 'azurerm_cdn_profile', 'azurerm_traffic_manager_profile', 'azurerm_api_management', 'azurerm_static_site', 'azurerm_static_web_app'], { role: 'entry' }),
  ...nodes(['azurerm_dns_zone', 'azurerm_private_dns_zone', 'azurerm_private_dns_resolver'], { offPath: true }),
  ...nodes([
    'azurerm_private_endpoint', 'azurerm_private_link_service', 'azurerm_local_network_gateway', 'azurerm_express_route_circuit', 'azurerm_express_route_gateway',
    'azurerm_express_route_port', 'azurerm_virtual_wan', 'azurerm_virtual_hub', 'azurerm_vpn_site', 'azurerm_route_server', 'azurerm_network_ddos_protection_plan',
    'azurerm_network_manager', 'azurerm_network_watcher',
  ]),
  // 処理
  ...nodes([
    'azurerm_linux_virtual_machine', 'azurerm_windows_virtual_machine', 'azurerm_virtual_machine', 'azurerm_linux_virtual_machine_scale_set',
    'azurerm_windows_virtual_machine_scale_set', 'azurerm_virtual_machine_scale_set', 'azurerm_orchestrated_virtual_machine_scale_set', 'azurerm_dedicated_host',
    'azurerm_dedicated_host_group', 'azurerm_kubernetes_cluster', 'azurerm_kubernetes_cluster_node_pool', 'azurerm_kubernetes_fleet_manager',
    'azurerm_arc_kubernetes_cluster', 'azurerm_redhat_openshift_cluster', 'azurerm_container_app', 'azurerm_container_app_environment', 'azurerm_container_app_job',
    'azurerm_container_group', 'azurerm_service_plan', 'azurerm_app_service_plan', 'azurerm_linux_web_app', 'azurerm_windows_web_app', 'azurerm_app_service',
    'azurerm_linux_function_app', 'azurerm_windows_function_app', 'azurerm_function_app', 'azurerm_function_app_flex_consumption', 'azurerm_app_service_environment',
    'azurerm_app_service_environment_v3', 'azurerm_logic_app_standard', 'azurerm_logic_app_workflow', 'azurerm_logic_app_integration_account', 'azurerm_batch_account',
    'azurerm_batch_pool', 'azurerm_service_fabric_cluster', 'azurerm_spring_cloud_service', 'azurerm_spring_cloud_app', 'azurerm_virtual_desktop_application_group',
    'azurerm_virtual_desktop_host_pool', 'azurerm_virtual_desktop_workspace', 'azurerm_vmware_private_cloud', 'azurerm_automation_account', 'azurerm_dev_center',
    'azurerm_dev_test_lab', 'azurerm_dev_test_linux_virtual_machine', 'azurerm_dev_test_windows_virtual_machine', 'azurerm_load_test',
  ]),
  // データ
  ...nodes([
    'azurerm_mssql_server', 'azurerm_sql_server', 'azurerm_mssql_database', 'azurerm_sql_database', 'azurerm_mssql_elasticpool', 'azurerm_mssql_managed_instance',
    'azurerm_postgresql_flexible_server', 'azurerm_postgresql_server', 'azurerm_mysql_flexible_server', 'azurerm_mysql_server', 'azurerm_mariadb_server',
    'azurerm_redis_cache', 'azurerm_managed_redis', 'azurerm_cosmosdb_postgresql_cluster', 'azurerm_mongo_cluster',
  ], { networkOnly: true }),
  ...nodes([
    'azurerm_storage_account', 'azurerm_data_lake_store', 'azurerm_netapp_account', 'azurerm_netapp_volume', 'azurerm_storage_sync', 'azurerm_elastic_san',
    'azurerm_managed_disk', 'azurerm_cosmosdb_account', 'azurerm_kusto_cluster', 'azurerm_synapse_workspace', 'azurerm_synapse_spark_pool', 'azurerm_synapse_sql_pool',
    'azurerm_databricks_workspace', 'azurerm_hdinsight_hadoop_cluster', 'azurerm_hdinsight_hbase_cluster', 'azurerm_hdinsight_interactive_query_cluster',
    'azurerm_hdinsight_kafka_cluster', 'azurerm_hdinsight_spark_cluster', 'azurerm_data_factory', 'azurerm_data_factory_pipeline', 'azurerm_data_share_account',
    'azurerm_analysis_services_server', 'azurerm_powerbi_embedded', 'azurerm_purview_account', 'azurerm_stream_analytics_job', 'azurerm_database_migration_project',
    'azurerm_database_migration_service', 'azurerm_confidential_ledger',
  ]),
  // メッセージ
  ...nodes([
    'azurerm_servicebus_namespace', 'azurerm_servicebus_queue', 'azurerm_servicebus_topic', 'azurerm_eventhub', 'azurerm_eventhub_namespace', 'azurerm_eventhub_cluster',
    'azurerm_eventgrid_domain', 'azurerm_eventgrid_namespace', 'azurerm_eventgrid_system_topic', 'azurerm_eventgrid_topic', 'azurerm_notification_hub',
    'azurerm_notification_hub_namespace', 'azurerm_relay_namespace', 'azurerm_signalr_service', 'azurerm_web_pubsub', 'azurerm_iothub', 'azurerm_iothub_dps',
    'azurerm_iothub_device_update_account', 'azurerm_iotcentral_application', 'azurerm_digital_twins_instance', 'azurerm_communication_service',
    'azurerm_email_communication_service',
  ]),
  // セキュリティ・権限
  azurerm_user_assigned_identity: { role: 'identity' },
  azurerm_system_assigned_identity: { role: 'identity' },
  azurerm_external_principal: { role: 'identity' },
  ...nodes(['azuread_service_principal', 'azuread_user', 'azuread_group', 'azuread_group_without_members'], { role: 'identity' }),
  ...nodes([
    'azuread_application', 'azuread_application_from_template', 'azuread_application_registration', 'azurerm_aadb2c_directory', 'azurerm_active_directory_domain_service',
    'azurerm_key_vault', 'azurerm_key_vault_key', 'azurerm_key_vault_secret', 'azurerm_key_vault_managed_hardware_security_module', 'azurerm_attestation_provider',
    'azurerm_disk_encryption_set', 'azurerm_firewall_policy', 'azurerm_web_application_firewall_policy', 'azurerm_frontdoor_firewall_policy',
    'azurerm_cdn_frontdoor_firewall_policy', 'azurerm_sentinel_log_analytics_workspace_onboarding', 'azurerm_recovery_services_vault',
    'azurerm_data_protection_backup_vault',
  ]),
  // AI
  ...nodes([
    'azurerm_ai_foundry', 'azurerm_ai_foundry_project', 'azurerm_cognitive_account', 'azurerm_machine_learning_workspace', 'azurerm_machine_learning_compute_cluster',
    'azurerm_machine_learning_compute_instance', 'azurerm_search_service', 'azurerm_bot_service_azure_bot', 'azurerm_healthbot', 'azurerm_healthcare_service',
    'azurerm_video_indexer_account', 'azurerm_media_services_account', 'azurerm_maps_account',
  ]),
  // 監視・設定
  ...nodes(['azurerm_application_insights', 'azurerm_log_analytics_workspace', 'azurerm_monitor_workspace', 'azurerm_dashboard_grafana', 'azurerm_app_configuration']),
  azurerm_portal_dashboard: { offPath: true },
  // デプロイの成果物
  ...nodes(['azurerm_container_registry', 'azurerm_shared_image_gallery', 'azurerm_shared_image', 'azurerm_image'], { role: 'delivery', offPath: true }),
});

export const PART_TYPES = Object.freeze(new Set([
  // 枠や置き場所の情報。サブスクリプションと管理グループは権限の範囲としてだけ読む
  'azurerm_resource_group', 'azurerm_subscription', 'azurerm_management_group', 'azurerm_subnet', 'azurerm_availability_set', 'azurerm_proximity_placement_group',
  'azurerm_capacity_reservation_group',
  // ネットワークの付属物
  'azurerm_network_interface', 'azurerm_network_interface_security_group_association', 'azurerm_network_interface_application_security_group_association',
  'azurerm_network_interface_backend_address_pool_association', 'azurerm_network_interface_application_gateway_backend_address_pool_association',
  'azurerm_network_security_group', 'azurerm_network_security_rule', 'azurerm_subnet_network_security_group_association', 'azurerm_subnet_nat_gateway_association',
  'azurerm_subnet_route_table_association', 'azurerm_application_security_group', 'azurerm_app_service_virtual_network_swift_connection',
  'azurerm_application_load_balancer_subnet_association', 'azurerm_nat_gateway_public_ip_association', 'azurerm_nat_gateway_public_ip_prefix_association',
  'azurerm_public_ip', 'azurerm_public_ip_prefix', 'azurerm_custom_ip_prefix', 'azurerm_ip_group', 'azurerm_route', 'azurerm_route_table', 'azurerm_network_watcher_flow_log',
  'azurerm_virtual_network_peering', 'azurerm_virtual_network_gateway_connection', 'azurerm_lb_backend_address_pool', 'azurerm_dev_test_virtual_network',
  'azurerm_traffic_manager_azure_endpoint',
  // 入口の中の設定
  'azurerm_cdn_endpoint', 'azurerm_cdn_frontdoor_endpoint', 'azurerm_cdn_frontdoor_origin', 'azurerm_cdn_frontdoor_origin_group', 'azurerm_cdn_frontdoor_route',
  'azurerm_api_management_api',
  // 公開の設定
  'azurerm_storage_account_network_rules', 'azurerm_mssql_firewall_rule', 'azurerm_sql_firewall_rule', 'azurerm_postgresql_flexible_server_firewall_rule',
  'azurerm_postgresql_firewall_rule', 'azurerm_mysql_flexible_server_firewall_rule', 'azurerm_mysql_firewall_rule', 'azurerm_mariadb_firewall_rule',
  'azurerm_redis_firewall_rule', 'azurerm_synapse_firewall_rule', 'azurerm_cosmosdb_postgresql_firewall_rule', 'azurerm_mongo_cluster_firewall_rule',
  // 権限と統制
  'azurerm_role_assignment', 'azurerm_role_definition', 'azurerm_policy_assignment', 'azurerm_policy_definition', 'azurerm_security_center_contact',
  'azurerm_security_center_subscription_pricing', 'azuread_access_package', 'azuread_access_package_catalog', 'azuread_administrative_unit',
  'azuread_authentication_strength_policy', 'azuread_conditional_access_policy', 'azuread_custom_directory_role', 'azuread_directory_role', 'azuread_invitation',
  'azuread_synchronization_job',
  // 本体の中の入れ物。公開・暗号化・ネットワークの設定は本体が持つ
  'azurerm_storage_blob', 'azurerm_storage_container', 'azurerm_storage_data_lake_gen2_filesystem', 'azurerm_storage_queue', 'azurerm_storage_share', 'azurerm_storage_table',
  'azurerm_app_service_certificate', 'azurerm_logic_app_action_custom', 'azurerm_mssql_virtual_machine', 'azurerm_application_insights_workbook', 'azurerm_snapshot',
  // 別のリソースへの配線や監視の設定
  'azurerm_eventgrid_event_subscription', 'azurerm_monitor_action_group', 'azurerm_monitor_activity_log_alert', 'azurerm_monitor_autoscale_setting',
  'azurerm_monitor_diagnostic_setting', 'azurerm_monitor_metric_alert', 'azurerm_site_recovery_fabric', 'azurerm_site_recovery_replicated_vm',
]));

export const CONNECTIONS = Object.freeze([
  { type: 'azurerm_private_endpoint', from: 'self', to: 'private_service_connection.private_connection_resource_id', label: 'プライベート接続' },
  { type: 'azurerm_monitor_diagnostic_setting', from: 'target_resource_id', to: 'log_analytics_workspace_id', label: 'ログ出力' },
  { type: 'azurerm_monitor_diagnostic_setting', from: 'target_resource_id', to: 'storage_account_id', label: 'ログ出力' },
  { type: 'azurerm_eventgrid_event_subscription', from: 'scope', to: 'azure_function_endpoint.function_id', label: 'イベント配信' },
  { type: 'azurerm_eventgrid_event_subscription', from: 'scope', to: 'eventhub_id', label: 'イベント配信' },
  { type: 'azurerm_eventgrid_event_subscription', from: 'scope', to: 'service_bus_queue_id', label: 'イベント配信' },
  { type: 'azurerm_eventgrid_event_subscription', from: 'scope', to: 'service_bus_topic_id', label: 'イベント配信' },
  { type: 'azurerm_eventgrid_system_topic', from: 'source_resource_id', to: 'self', label: 'イベント発行' },
  { type: 'azurerm_traffic_manager_azure_endpoint', from: 'profile_id', to: 'target_resource_id', label: '振り分け' },
  { type: 'azurerm_cdn_endpoint', from: 'profile_name', to: 'origin.host_name', label: 'オリジン' },
]);

// 確かめた版は azurerm 2.99 / 3.117 / 4.70 / 5.12 の schema。別の名前で実在するものは、その名前を書く
const NOT_IN_PROVIDER = '全版で不在';

export const EXCLUDED = Object.freeze({
  azurerm_app_service_mobile: NOT_IN_PROVIDER,
  azurerm_backup_vault: '実在: azurerm_recovery_services_vault',
  azurerm_blockchain_member: NOT_IN_PROVIDER,
  azurerm_cloud_service: NOT_IN_PROVIDER,
  azurerm_data_catalog: NOT_IN_PROVIDER,
  azurerm_devtest_lab: '実在: azurerm_dev_test_lab',
  azurerm_devtest_virtual_network: '実在: azurerm_dev_test_virtual_network',
  azurerm_group: '実在: azurerm_resource_group',
  azurerm_monitor: '実在: azurerm_monitor_*',
  azurerm_sentinel_alert_rule: '実在: azurerm_sentinel_alert_rule_*',
  azurerm_sentinel_data_connector: '実在: azurerm_sentinel_data_connector_*',
  azurerm_virtual_machine_appliance: NOT_IN_PROVIDER,
});
