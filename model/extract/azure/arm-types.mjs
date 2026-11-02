// 抽出（Azure）: ARM の種類 → Terraform の種類の表。入口と、リソース ID の解釈の両方が使う。同じ実体は IaC が違っても同じ type にする。
//   [ARM の種類, Terraform の種類, 親を指す属性, 親までの段数（既定は 1）]
//   Terraform の種類が関数のものは、kind や属性で分かれる
//   親を指す属性は、Terraform で親の ID か名前を書く属性。ARM では親子の関係にしか現れない
// 表に無い種類は UNREAD_PREFIX を付けて残し、meta.unsupported の件数に出す。

export const UNREAD_PREFIX = 'arm_';

const textOf = (value) => (typeof value === 'string' ? value.toLowerCase() : '');

function virtualMachine({ properties }) {
  const { osProfile, storageProfile } = properties;
  if (osProfile?.linuxConfiguration) return 'azurerm_linux_virtual_machine';
  if (osProfile?.windowsConfiguration) return 'azurerm_windows_virtual_machine';
  const os = textOf(storageProfile?.osDisk?.osType);
  return os === 'linux' ? 'azurerm_linux_virtual_machine' : os === 'windows' ? 'azurerm_windows_virtual_machine' : 'azurerm_virtual_machine';
}

function scaleSet({ properties }) {
  if (textOf(properties.orchestrationMode) === 'flexible') return 'azurerm_orchestrated_virtual_machine_scale_set';
  const { osProfile, storageProfile } = properties.virtualMachineProfile ?? {};
  const disk = textOf(storageProfile?.osDisk?.osType);
  if (osProfile?.windowsConfiguration || disk === 'windows') return 'azurerm_windows_virtual_machine_scale_set';
  if (osProfile?.linuxConfiguration || disk === 'linux') return 'azurerm_linux_virtual_machine_scale_set';
  // OS が書かれていなければ、OS を問わない種類にする
  return 'azurerm_orchestrated_virtual_machine_scale_set';
}

/** kind の値で種類が決まる。書かれていなければ Windows の Web App（ARM の既定） */
function site({ kind, properties }) {
  const text = textOf(kind);
  const linux = text.includes('linux') || typeof properties.siteConfig?.linuxFxVersion === 'string';
  if (text.includes('workflowapp')) return 'azurerm_logic_app_standard';
  if (properties.functionAppConfig) return 'azurerm_function_app_flex_consumption';
  if (text.includes('functionapp')) return linux ? 'azurerm_linux_function_app' : 'azurerm_windows_function_app';
  return linux ? 'azurerm_linux_web_app' : 'azurerm_windows_web_app';
}

const frontDoorProfile = ({ sku }) => (textOf(sku?.name).includes('azurefrontdoor') ? 'azurerm_cdn_frontdoor_profile' : 'azurerm_cdn_profile');
const frontDoorPolicy = ({ sku }) => (textOf(sku?.name).includes('azurefrontdoor') ? 'azurerm_cdn_frontdoor_firewall_policy' : 'azurerm_frontdoor_firewall_policy');
const virtualHub = ({ properties }) => (properties.virtualWan ? 'azurerm_virtual_hub' : 'azurerm_route_server');
const hostingEnvironment = ({ kind }) => (textOf(kind).includes('asev2') ? 'azurerm_app_service_environment' : 'azurerm_app_service_environment_v3');
const devTestVm = ({ properties }) => (textOf(properties.osType) === 'windows' ? 'azurerm_dev_test_windows_virtual_machine' : 'azurerm_dev_test_linux_virtual_machine');
const mlWorkspace = ({ kind }) => ({ hub: 'azurerm_ai_foundry', project: 'azurerm_ai_foundry_project' })[textOf(kind)] ?? 'azurerm_machine_learning_workspace';
const mlCompute = ({ properties }) => (textOf(properties.computeType) === 'computeinstance' ? 'azurerm_machine_learning_compute_instance' : 'azurerm_machine_learning_compute_cluster');
const HDINSIGHT = Object.freeze({ hbase: 'hbase', interactivehive: 'interactive_query', kafka: 'kafka', spark: 'spark' });
const hdinsight = ({ properties }) => `azurerm_hdinsight_${HDINSIGHT[textOf(properties.clusterDefinition?.kind)] ?? 'hadoop'}_cluster`;

const ROWS = [
  // ネットワーク
  ['Microsoft.Network/virtualNetworks', 'azurerm_virtual_network'],
  ['Microsoft.Network/virtualNetworks/subnets', 'azurerm_subnet', 'virtual_network_name'],
  ['Microsoft.Network/virtualNetworks/virtualNetworkPeerings', 'azurerm_virtual_network_peering', 'virtual_network_name'],
  ['Microsoft.Network/natGateways', 'azurerm_nat_gateway'],
  ['Microsoft.Network/loadBalancers', 'azurerm_lb'],
  ['Microsoft.Network/loadBalancers/backendAddressPools', 'azurerm_lb_backend_address_pool', 'loadbalancer_id'],
  ['Microsoft.Network/applicationGateways', 'azurerm_application_gateway'],
  ['Microsoft.ServiceNetworking/trafficControllers', 'azurerm_application_load_balancer'],
  ['Microsoft.ServiceNetworking/trafficControllers/associations', 'azurerm_application_load_balancer_subnet_association', 'application_load_balancer_id'],
  ['Microsoft.Network/bastionHosts', 'azurerm_bastion_host'],
  ['Microsoft.Network/azureFirewalls', 'azurerm_firewall'],
  ['Microsoft.Network/virtualNetworkGateways', 'azurerm_virtual_network_gateway'],
  ['Microsoft.Network/connections', 'azurerm_virtual_network_gateway_connection'],
  ['Microsoft.Network/vpnGateways', 'azurerm_vpn_gateway'],
  ['Microsoft.Network/p2svpnGateways', 'azurerm_point_to_site_vpn_gateway'],
  ['Microsoft.Network/frontDoors', 'azurerm_frontdoor'],
  ['Microsoft.Cdn/profiles', frontDoorProfile],
  ['Microsoft.Cdn/profiles/endpoints', 'azurerm_cdn_endpoint', 'profile_name'],
  ['Microsoft.Cdn/profiles/afdEndpoints', 'azurerm_cdn_frontdoor_endpoint', 'cdn_frontdoor_profile_id'],
  ['Microsoft.Cdn/profiles/afdEndpoints/routes', 'azurerm_cdn_frontdoor_route', 'cdn_frontdoor_endpoint_id'],
  ['Microsoft.Cdn/profiles/originGroups', 'azurerm_cdn_frontdoor_origin_group', 'cdn_frontdoor_profile_id'],
  ['Microsoft.Cdn/profiles/originGroups/origins', 'azurerm_cdn_frontdoor_origin', 'cdn_frontdoor_origin_group_id'],
  ['Microsoft.Network/trafficManagerProfiles', 'azurerm_traffic_manager_profile'],
  ['Microsoft.Network/trafficManagerProfiles/azureEndpoints', 'azurerm_traffic_manager_azure_endpoint', 'profile_id'],
  ['Microsoft.ApiManagement/service', 'azurerm_api_management'],
  ['Microsoft.ApiManagement/service/apis', 'azurerm_api_management_api', 'api_management_name'],
  ['Microsoft.Web/staticSites', 'azurerm_static_web_app'],
  ['Microsoft.Network/dnsZones', 'azurerm_dns_zone'],
  ['Microsoft.Network/privateDnsZones', 'azurerm_private_dns_zone'],
  ['Microsoft.Network/dnsResolvers', 'azurerm_private_dns_resolver'],
  ['Microsoft.Network/privateEndpoints', 'azurerm_private_endpoint'],
  ['Microsoft.Network/privateLinkServices', 'azurerm_private_link_service'],
  ['Microsoft.Network/localNetworkGateways', 'azurerm_local_network_gateway'],
  ['Microsoft.Network/expressRouteCircuits', 'azurerm_express_route_circuit'],
  ['Microsoft.Network/expressRouteGateways', 'azurerm_express_route_gateway'],
  ['Microsoft.Network/ExpressRoutePorts', 'azurerm_express_route_port'],
  ['Microsoft.Network/virtualWans', 'azurerm_virtual_wan'],
  ['Microsoft.Network/virtualHubs', virtualHub],
  ['Microsoft.Network/vpnSites', 'azurerm_vpn_site'],
  ['Microsoft.Network/ddosProtectionPlans', 'azurerm_network_ddos_protection_plan'],
  ['Microsoft.Network/networkManagers', 'azurerm_network_manager'],
  ['Microsoft.Network/networkWatchers', 'azurerm_network_watcher'],
  ['Microsoft.Network/networkWatchers/flowLogs', 'azurerm_network_watcher_flow_log', 'network_watcher_name'],
  ['Microsoft.Network/publicIPAddresses', 'azurerm_public_ip'],
  ['Microsoft.Network/publicIPPrefixes', 'azurerm_public_ip_prefix'],
  ['Microsoft.Network/customIpPrefixes', 'azurerm_custom_ip_prefix'],
  ['Microsoft.Network/ipGroups', 'azurerm_ip_group'],
  ['Microsoft.Network/routeTables', 'azurerm_route_table'],
  ['Microsoft.Network/routeTables/routes', 'azurerm_route', 'route_table_name'],
  ['Microsoft.Network/networkSecurityGroups', 'azurerm_network_security_group'],
  ['Microsoft.Network/networkSecurityGroups/securityRules', 'azurerm_network_security_rule', 'network_security_group_name'],
  ['Microsoft.Network/applicationSecurityGroups', 'azurerm_application_security_group'],
  ['Microsoft.Network/networkInterfaces', 'azurerm_network_interface'],
  ['Microsoft.Network/firewallPolicies', 'azurerm_firewall_policy'],
  ['Microsoft.Network/ApplicationGatewayWebApplicationFirewallPolicies', 'azurerm_web_application_firewall_policy'],
  ['Microsoft.Network/FrontDoorWebApplicationFirewallPolicies', frontDoorPolicy],
  // 処理
  ['Microsoft.Compute/virtualMachines', virtualMachine],
  ['Microsoft.Compute/virtualMachineScaleSets', scaleSet],
  ['Microsoft.Compute/hostGroups', 'azurerm_dedicated_host_group'],
  ['Microsoft.Compute/hostGroups/hosts', 'azurerm_dedicated_host', 'dedicated_host_group_id'],
  ['Microsoft.Compute/availabilitySets', 'azurerm_availability_set'],
  ['Microsoft.Compute/proximityPlacementGroups', 'azurerm_proximity_placement_group'],
  ['Microsoft.Compute/capacityReservationGroups', 'azurerm_capacity_reservation_group'],
  ['Microsoft.Compute/disks', 'azurerm_managed_disk'],
  ['Microsoft.Compute/snapshots', 'azurerm_snapshot'],
  ['Microsoft.Compute/images', 'azurerm_image'],
  ['Microsoft.Compute/galleries', 'azurerm_shared_image_gallery'],
  ['Microsoft.Compute/galleries/images', 'azurerm_shared_image', 'gallery_name'],
  ['Microsoft.Compute/diskEncryptionSets', 'azurerm_disk_encryption_set'],
  ['Microsoft.ContainerService/managedClusters', 'azurerm_kubernetes_cluster'],
  ['Microsoft.ContainerService/managedClusters/agentPools', 'azurerm_kubernetes_cluster_node_pool', 'kubernetes_cluster_id'],
  ['Microsoft.ContainerService/fleets', 'azurerm_kubernetes_fleet_manager'],
  ['Microsoft.Kubernetes/connectedClusters', 'azurerm_arc_kubernetes_cluster'],
  ['Microsoft.RedHatOpenShift/openShiftClusters', 'azurerm_redhat_openshift_cluster'],
  ['Microsoft.App/containerApps', 'azurerm_container_app'],
  ['Microsoft.App/managedEnvironments', 'azurerm_container_app_environment'],
  ['Microsoft.App/jobs', 'azurerm_container_app_job'],
  ['Microsoft.ContainerInstance/containerGroups', 'azurerm_container_group'],
  ['Microsoft.Web/serverfarms', 'azurerm_service_plan'],
  ['Microsoft.Web/sites', site],
  ['Microsoft.Web/sites/networkConfig', 'azurerm_app_service_virtual_network_swift_connection', 'app_service_id'],
  ['Microsoft.Web/hostingEnvironments', hostingEnvironment],
  ['Microsoft.Web/certificates', 'azurerm_app_service_certificate'],
  ['Microsoft.Logic/workflows', 'azurerm_logic_app_workflow'],
  ['Microsoft.Logic/integrationAccounts', 'azurerm_logic_app_integration_account'],
  ['Microsoft.Batch/batchAccounts', 'azurerm_batch_account'],
  ['Microsoft.Batch/batchAccounts/pools', 'azurerm_batch_pool', 'account_name'],
  ['Microsoft.ServiceFabric/clusters', 'azurerm_service_fabric_cluster'],
  ['Microsoft.AppPlatform/Spring', 'azurerm_spring_cloud_service'],
  ['Microsoft.AppPlatform/Spring/apps', 'azurerm_spring_cloud_app', 'service_name'],
  ['Microsoft.DesktopVirtualization/applicationGroups', 'azurerm_virtual_desktop_application_group'],
  ['Microsoft.DesktopVirtualization/hostPools', 'azurerm_virtual_desktop_host_pool'],
  ['Microsoft.DesktopVirtualization/workspaces', 'azurerm_virtual_desktop_workspace'],
  ['Microsoft.AVS/privateClouds', 'azurerm_vmware_private_cloud'],
  ['Microsoft.Automation/automationAccounts', 'azurerm_automation_account'],
  ['Microsoft.DevCenter/devcenters', 'azurerm_dev_center'],
  ['Microsoft.DevTestLab/labs', 'azurerm_dev_test_lab'],
  ['Microsoft.DevTestLab/labs/virtualMachines', devTestVm, 'lab_name'],
  ['Microsoft.DevTestLab/labs/virtualNetworks', 'azurerm_dev_test_virtual_network', 'lab_name'],
  ['Microsoft.LoadTestService/loadTests', 'azurerm_load_test'],
  ['Microsoft.SqlVirtualMachine/sqlVirtualMachines', 'azurerm_mssql_virtual_machine'],
  // データ
  ['Microsoft.Sql/servers', 'azurerm_mssql_server'],
  ['Microsoft.Sql/servers/databases', 'azurerm_mssql_database', 'server_id'],
  ['Microsoft.Sql/servers/elasticPools', 'azurerm_mssql_elasticpool', 'server_name'],
  ['Microsoft.Sql/servers/firewallRules', 'azurerm_mssql_firewall_rule', 'server_id'],
  ['Microsoft.Sql/managedInstances', 'azurerm_mssql_managed_instance'],
  ['Microsoft.DBforPostgreSQL/flexibleServers', 'azurerm_postgresql_flexible_server'],
  ['Microsoft.DBforPostgreSQL/flexibleServers/firewallRules', 'azurerm_postgresql_flexible_server_firewall_rule', 'server_id'],
  ['Microsoft.DBforPostgreSQL/servers', 'azurerm_postgresql_server'],
  ['Microsoft.DBforPostgreSQL/servers/firewallRules', 'azurerm_postgresql_firewall_rule', 'server_name'],
  ['Microsoft.DBforPostgreSQL/serverGroupsv2', 'azurerm_cosmosdb_postgresql_cluster'],
  ['Microsoft.DBforPostgreSQL/serverGroupsv2/firewallRules', 'azurerm_cosmosdb_postgresql_firewall_rule', 'cluster_id'],
  ['Microsoft.DBforMySQL/flexibleServers', 'azurerm_mysql_flexible_server'],
  ['Microsoft.DBforMySQL/flexibleServers/firewallRules', 'azurerm_mysql_flexible_server_firewall_rule', 'server_name'],
  ['Microsoft.DBforMySQL/servers', 'azurerm_mysql_server'],
  ['Microsoft.DBforMySQL/servers/firewallRules', 'azurerm_mysql_firewall_rule', 'server_name'],
  ['Microsoft.DBforMariaDB/servers', 'azurerm_mariadb_server'],
  ['Microsoft.DBforMariaDB/servers/firewallRules', 'azurerm_mariadb_firewall_rule', 'server_name'],
  ['Microsoft.Cache/redis', 'azurerm_redis_cache'],
  ['Microsoft.Cache/redis/firewallRules', 'azurerm_redis_firewall_rule', 'redis_cache_name'],
  ['Microsoft.Cache/redisEnterprise', 'azurerm_managed_redis'],
  ['Microsoft.DocumentDB/databaseAccounts', 'azurerm_cosmosdb_account'],
  ['Microsoft.DocumentDB/mongoClusters', 'azurerm_mongo_cluster'],
  ['Microsoft.DocumentDB/mongoClusters/firewallRules', 'azurerm_mongo_cluster_firewall_rule', 'mongo_cluster_id'],
  ['Microsoft.Storage/storageAccounts', 'azurerm_storage_account'],
  ['Microsoft.Storage/storageAccounts/blobServices/containers', 'azurerm_storage_container', 'storage_account_id', 2],
  ['Microsoft.Storage/storageAccounts/fileServices/shares', 'azurerm_storage_share', 'storage_account_id', 2],
  ['Microsoft.Storage/storageAccounts/queueServices/queues', 'azurerm_storage_queue', 'storage_account_id', 2],
  ['Microsoft.Storage/storageAccounts/tableServices/tables', 'azurerm_storage_table', 'storage_account_id', 2],
  ['Microsoft.DataLakeStore/accounts', 'azurerm_data_lake_store'],
  ['Microsoft.NetApp/netAppAccounts', 'azurerm_netapp_account'],
  ['Microsoft.NetApp/netAppAccounts/capacityPools/volumes', 'azurerm_netapp_volume', 'account_name', 2],
  ['Microsoft.StorageSync/storageSyncServices', 'azurerm_storage_sync'],
  ['Microsoft.ElasticSan/elasticSans', 'azurerm_elastic_san'],
  ['Microsoft.Kusto/clusters', 'azurerm_kusto_cluster'],
  ['Microsoft.Synapse/workspaces', 'azurerm_synapse_workspace'],
  ['Microsoft.Synapse/workspaces/bigDataPools', 'azurerm_synapse_spark_pool', 'synapse_workspace_id'],
  ['Microsoft.Synapse/workspaces/sqlPools', 'azurerm_synapse_sql_pool', 'synapse_workspace_id'],
  ['Microsoft.Synapse/workspaces/firewallRules', 'azurerm_synapse_firewall_rule', 'synapse_workspace_id'],
  ['Microsoft.Databricks/workspaces', 'azurerm_databricks_workspace'],
  ['Microsoft.HDInsight/clusters', hdinsight],
  ['Microsoft.DataFactory/factories', 'azurerm_data_factory'],
  ['Microsoft.DataFactory/factories/pipelines', 'azurerm_data_factory_pipeline', 'data_factory_id'],
  ['Microsoft.DataShare/accounts', 'azurerm_data_share_account'],
  ['Microsoft.AnalysisServices/servers', 'azurerm_analysis_services_server'],
  ['Microsoft.PowerBIDedicated/capacities', 'azurerm_powerbi_embedded'],
  ['Microsoft.Purview/accounts', 'azurerm_purview_account'],
  ['Microsoft.StreamAnalytics/streamingjobs', 'azurerm_stream_analytics_job'],
  ['Microsoft.DataMigration/services', 'azurerm_database_migration_service'],
  ['Microsoft.DataMigration/services/projects', 'azurerm_database_migration_project', 'service_name'],
  ['Microsoft.ConfidentialLedger/ledgers', 'azurerm_confidential_ledger'],
  // メッセージ
  ['Microsoft.ServiceBus/namespaces', 'azurerm_servicebus_namespace'],
  ['Microsoft.ServiceBus/namespaces/queues', 'azurerm_servicebus_queue', 'namespace_id'],
  ['Microsoft.ServiceBus/namespaces/topics', 'azurerm_servicebus_topic', 'namespace_id'],
  ['Microsoft.EventHub/namespaces', 'azurerm_eventhub_namespace'],
  ['Microsoft.EventHub/namespaces/eventhubs', 'azurerm_eventhub', 'namespace_id'],
  ['Microsoft.EventHub/clusters', 'azurerm_eventhub_cluster'],
  ['Microsoft.EventGrid/domains', 'azurerm_eventgrid_domain'],
  ['Microsoft.EventGrid/namespaces', 'azurerm_eventgrid_namespace'],
  ['Microsoft.EventGrid/systemTopics', 'azurerm_eventgrid_system_topic'],
  ['Microsoft.EventGrid/systemTopics/eventSubscriptions', 'azurerm_eventgrid_event_subscription', 'scope'],
  ['Microsoft.EventGrid/topics', 'azurerm_eventgrid_topic'],
  ['Microsoft.EventGrid/eventSubscriptions', 'azurerm_eventgrid_event_subscription'],
  ['Microsoft.NotificationHubs/namespaces', 'azurerm_notification_hub_namespace'],
  ['Microsoft.NotificationHubs/namespaces/notificationHubs', 'azurerm_notification_hub', 'namespace_name'],
  ['Microsoft.Relay/namespaces', 'azurerm_relay_namespace'],
  ['Microsoft.SignalRService/signalR', 'azurerm_signalr_service'],
  ['Microsoft.SignalRService/webPubSub', 'azurerm_web_pubsub'],
  ['Microsoft.Devices/IotHubs', 'azurerm_iothub'],
  ['Microsoft.Devices/provisioningServices', 'azurerm_iothub_dps'],
  ['Microsoft.DeviceUpdate/accounts', 'azurerm_iothub_device_update_account'],
  ['Microsoft.IoTCentral/iotApps', 'azurerm_iotcentral_application'],
  ['Microsoft.DigitalTwins/digitalTwinsInstances', 'azurerm_digital_twins_instance'],
  ['Microsoft.Communication/communicationServices', 'azurerm_communication_service'],
  ['Microsoft.Communication/emailServices', 'azurerm_email_communication_service'],
  // セキュリティ・権限
  ['Microsoft.ManagedIdentity/userAssignedIdentities', 'azurerm_user_assigned_identity'],
  ['Microsoft.AzureActiveDirectory/b2cDirectories', 'azurerm_aadb2c_directory'],
  ['Microsoft.AAD/domainServices', 'azurerm_active_directory_domain_service'],
  ['Microsoft.KeyVault/vaults', 'azurerm_key_vault'],
  ['Microsoft.KeyVault/vaults/keys', 'azurerm_key_vault_key', 'key_vault_id'],
  ['Microsoft.KeyVault/vaults/secrets', 'azurerm_key_vault_secret', 'key_vault_id'],
  ['Microsoft.KeyVault/managedHSMs', 'azurerm_key_vault_managed_hardware_security_module'],
  ['Microsoft.Attestation/attestationProviders', 'azurerm_attestation_provider'],
  ['Microsoft.SecurityInsights/onboardingStates', 'azurerm_sentinel_log_analytics_workspace_onboarding'],
  ['Microsoft.RecoveryServices/vaults', 'azurerm_recovery_services_vault'],
  ['Microsoft.RecoveryServices/vaults/replicationFabrics', 'azurerm_site_recovery_fabric', 'recovery_vault_name'],
  ['Microsoft.RecoveryServices/vaults/replicationFabrics/replicationProtectionContainers/replicationProtectedItems', 'azurerm_site_recovery_replicated_vm', 'recovery_vault_name', 3],
  ['Microsoft.DataProtection/backupVaults', 'azurerm_data_protection_backup_vault'],
  ['Microsoft.Authorization/roleAssignments', 'azurerm_role_assignment'],
  ['Microsoft.Authorization/roleDefinitions', 'azurerm_role_definition'],
  ['Microsoft.Authorization/policyAssignments', 'azurerm_policy_assignment'],
  ['Microsoft.Authorization/policyDefinitions', 'azurerm_policy_definition'],
  ['Microsoft.Security/securityContacts', 'azurerm_security_center_contact'],
  ['Microsoft.Security/pricings', 'azurerm_security_center_subscription_pricing'],
  ['Microsoft.Resources/resourceGroups', 'azurerm_resource_group'],
  ['Microsoft.Subscription/subscriptions', 'azurerm_subscription'],
  ['Microsoft.Management/managementGroups', 'azurerm_management_group'],
  // AI
  ['Microsoft.MachineLearningServices/workspaces', mlWorkspace],
  ['Microsoft.MachineLearningServices/workspaces/computes', mlCompute, 'machine_learning_workspace_id'],
  ['Microsoft.CognitiveServices/accounts', 'azurerm_cognitive_account'],
  ['Microsoft.Search/searchServices', 'azurerm_search_service'],
  ['Microsoft.BotService/botServices', 'azurerm_bot_service_azure_bot'],
  ['Microsoft.HealthBot/healthBots', 'azurerm_healthbot'],
  ['Microsoft.HealthcareApis/services', 'azurerm_healthcare_service'],
  ['Microsoft.VideoIndexer/accounts', 'azurerm_video_indexer_account'],
  ['Microsoft.Media/mediaservices', 'azurerm_media_services_account'],
  ['Microsoft.Maps/accounts', 'azurerm_maps_account'],
  // 監視・設定
  ['Microsoft.Insights/components', 'azurerm_application_insights'],
  ['Microsoft.Insights/workbooks', 'azurerm_application_insights_workbook'],
  ['Microsoft.Insights/actionGroups', 'azurerm_monitor_action_group'],
  ['Microsoft.Insights/activityLogAlerts', 'azurerm_monitor_activity_log_alert'],
  ['Microsoft.Insights/autoscalesettings', 'azurerm_monitor_autoscale_setting'],
  ['Microsoft.Insights/diagnosticSettings', 'azurerm_monitor_diagnostic_setting'],
  ['Microsoft.Insights/metricAlerts', 'azurerm_monitor_metric_alert'],
  ['Microsoft.OperationalInsights/workspaces', 'azurerm_log_analytics_workspace'],
  ['Microsoft.Monitor/accounts', 'azurerm_monitor_workspace'],
  ['Microsoft.Dashboard/grafana', 'azurerm_dashboard_grafana'],
  ['Microsoft.AppConfiguration/configurationStores', 'azurerm_app_configuration'],
  ['Microsoft.Portal/dashboards', 'azurerm_portal_dashboard'],
  // デプロイの成果物
  ['Microsoft.ContainerRegistry/registries', 'azurerm_container_registry'],
];

// 中間の入れ物で、Terraform に対応するリソースが無い種類。読み飛ばしても事実は減らない
const CONTAINERS = ['Microsoft.Storage/storageAccounts/blobServices', 'Microsoft.Storage/storageAccounts/fileServices', 'Microsoft.Storage/storageAccounts/queueServices', 'Microsoft.Storage/storageAccounts/tableServices', 'Microsoft.NetApp/netAppAccounts/capacityPools', 'Microsoft.Web/sites/config'];

const TABLE = new Map(ROWS.map(([arm, type, parent, up = 1]) => [arm.toLowerCase(), { arm, type, parent, up }]));

export const rowOf = (armType) => TABLE.get(armType.toLowerCase());
export const isContainer = (armType) => CONTAINERS.some((c) => c.toLowerCase() === armType.toLowerCase());

export const ARM_ROWS = Object.freeze(ROWS);

// 関数の行が返す種類
export const VARIANT_TYPES = Object.freeze([
  'azurerm_linux_virtual_machine', 'azurerm_windows_virtual_machine', 'azurerm_virtual_machine', 'azurerm_linux_virtual_machine_scale_set', 'azurerm_windows_virtual_machine_scale_set',
  'azurerm_orchestrated_virtual_machine_scale_set', 'azurerm_linux_web_app', 'azurerm_windows_web_app', 'azurerm_linux_function_app',
  'azurerm_windows_function_app', 'azurerm_function_app_flex_consumption', 'azurerm_logic_app_standard', 'azurerm_app_service_environment', 'azurerm_app_service_environment_v3',
  'azurerm_cdn_frontdoor_profile', 'azurerm_cdn_profile', 'azurerm_cdn_frontdoor_firewall_policy', 'azurerm_frontdoor_firewall_policy', 'azurerm_virtual_hub', 'azurerm_route_server',
  'azurerm_dev_test_linux_virtual_machine', 'azurerm_dev_test_windows_virtual_machine', 'azurerm_ai_foundry', 'azurerm_ai_foundry_project', 'azurerm_machine_learning_workspace',
  'azurerm_machine_learning_compute_cluster', 'azurerm_machine_learning_compute_instance', 'azurerm_hdinsight_hadoop_cluster', 'azurerm_hdinsight_hbase_cluster',
  'azurerm_hdinsight_interactive_query_cluster', 'azurerm_hdinsight_kafka_cluster', 'azurerm_hdinsight_spark_cluster',
]);

// ARM に行を持たない Terraform の種類と、その理由。azuread_* は Microsoft Graph の実体で、ARM の外。分解で作る関連付けは resources.mjs の DERIVED_TYPES
export const WITHOUT_ARM_ROW = Object.freeze({
  azurerm_app_service: '旧名: Microsoft.Web/sites',
  azurerm_app_service_plan: '旧名: Microsoft.Web/serverfarms',
  azurerm_function_app: '旧名: Microsoft.Web/sites',
  azurerm_virtual_machine_scale_set: '旧名: Microsoft.Compute/virtualMachineScaleSets',
  azurerm_sql_server: '旧名: Microsoft.Sql/servers',
  azurerm_sql_database: '旧名: Microsoft.Sql/servers/databases',
  azurerm_sql_firewall_rule: '旧名: Microsoft.Sql/servers/firewallRules',
  azurerm_static_site: '旧名: Microsoft.Web/staticSites',
  azurerm_external_principal: 'infralens が作る実体',
  azurerm_system_assigned_identity: 'infralens が作る実体',
  azurerm_logic_app_action_custom: 'ARM ではワークフローの定義の中',
  azurerm_storage_account_network_rules: 'ARM ではアカウントの networkAcls',
  azurerm_storage_blob: 'ARM に種類が無い',
  azurerm_storage_data_lake_gen2_filesystem: 'ARM では blobServices/containers',
});
