// リソースの種類ごとに「運用で見たい設定値」を集める（GCP）。表に無い種類は設定の欄を出さない。
import { UNKNOWN, valueAt } from '../plan.mjs';

const PENDING = '未確定';

function fmt(value) {
  if (value === UNKNOWN) return { value: PENDING, pending: true };
  if (value == null || value === '') return null;
  if (typeof value === 'boolean') return { value: value ? '有効' : '無効' };
  if (Array.isArray(value)) return value.length ? { value: value.join(', '), items: value } : null;
  return ['string', 'number'].includes(typeof value) ? { value: String(value) } : null;
}

// 種類 → [項目名, 属性のパス]。先頭の値を一覧の要約にする
const SETTINGS = Object.freeze({
  google_compute_instance: [['マシンタイプ', 'machine_type'], ['ゾーン', 'zone'], ['タグ', 'tags']],
  google_compute_instance_group_manager: [['台数', 'target_size'], ['ゾーン', 'zone']],
  google_compute_region_instance_group_manager: [['台数', 'target_size'], ['リージョン', 'region']],
  google_compute_disk: [['種類', 'type'], ['サイズ（GB）', 'size']],
  google_compute_network: [['サブネット自動作成', 'auto_create_subnetworks'], ['経路モード', 'routing_mode']],
  google_compute_forwarding_rule: [['方式', 'load_balancing_scheme'], ['ポート', 'port_range']],
  google_compute_global_forwarding_rule: [['方式', 'load_balancing_scheme'], ['ポート', 'port_range']],
  google_container_cluster: [['場所', 'location'], ['チャネル', 'release_channel.0.channel'], ['Autopilot', 'enable_autopilot']],
  google_container_node_pool: [['マシンタイプ', 'node_config.0.machine_type'], ['ノード数', 'node_count']],
  google_cloud_run_v2_service: [['イメージ', 'template.0.containers.0.image'], ['ingress', 'ingress'], ['場所', 'location']],
  google_cloud_run_v2_job: [['イメージ', 'template.0.template.0.containers.0.image'], ['場所', 'location']],
  google_cloud_run_service: [['イメージ', 'template.0.spec.0.containers.0.image'], ['場所', 'location']],
  google_cloudfunctions2_function: [['ランタイム', 'build_config.0.runtime'], ['エントリポイント', 'build_config.0.entry_point'], ['ingress', 'service_config.0.ingress_settings']],
  google_cloudfunctions_function: [['ランタイム', 'runtime'], ['エントリポイント', 'entry_point'], ['ingress', 'ingress_settings']],
  google_sql_database_instance: [['バージョン', 'database_version'], ['ティア', 'settings.0.tier'], ['可用性', 'settings.0.availability_type']],
  google_alloydb_instance: [['種別', 'instance_type'], ['マシン', 'machine_config.0.cpu_count']],
  google_redis_instance: [['ティア', 'tier'], ['メモリ（GB）', 'memory_size_gb'], ['バージョン', 'redis_version']],
  google_memcache_instance: [['ノード数', 'node_count'], ['バージョン', 'memcache_version']],
  google_spanner_instance: [['構成', 'config'], ['ノード数', 'num_nodes']],
  google_bigquery_dataset: [['場所', 'location'], ['既定の有効期限（ミリ秒）', 'default_table_expiration_ms']],
  google_storage_bucket: [['場所', 'location'], ['ストレージクラス', 'storage_class'], ['公開防止', 'public_access_prevention'], ['均一なアクセス制御', 'uniform_bucket_level_access']],
  google_pubsub_subscription: [['確認の期限（秒）', 'ack_deadline_seconds'], ['保持期間', 'message_retention_duration']],
  google_cloud_scheduler_job: [['スケジュール', 'schedule'], ['タイムゾーン', 'time_zone']],
  google_kms_crypto_key: [['用途', 'purpose'], ['ローテーション', 'rotation_period']],
  google_vpc_access_connector: [['CIDR', 'ip_cidr_range'], ['マシンタイプ', 'machine_type']],
  google_compute_router_nat: [['アドレスの割り当て', 'nat_ip_allocate_option'], ['対象', 'source_subnetwork_ip_ranges_to_nat']],
  google_service_account: [['アカウント', 'account_id'], ['表示名', 'display_name']],
  google_artifact_registry_repository: [['形式', 'format'], ['場所', 'location']],
});

/** @returns {{ summary: string, settings: Array<{ label: string, value: string, items?: string[], pending?: boolean }> }} */
export function settingsOf(r) {
  const read = (SETTINGS[r.type] ?? []).map(([label, path]) => ({ label, raw: valueAt(r, path) }));
  const settings = read.flatMap(({ label, raw }) => {
    const f = fmt(raw);
    return f ? [{ label, ...f }] : [];
  });
  // 有効・無効だけでは、何のことか要約にならない
  const summary = read.find(({ raw }) => ['string', 'number'].includes(typeof raw) && raw !== '');
  return { summary: summary ? String(summary.raw) : '', settings };
}
