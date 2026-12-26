import { valueAt } from '../../../../model/extract/plan/plan.mjs';
import { settingRows } from '../../../../model/extract/settings.mjs';

const SETTINGS = Object.freeze({
  cloudflare_zone: [['ドメイン', 'name'], ['種類', 'type'], ['停止中', 'paused']],
  cloudflare_workers_script: [['互換日', 'compatibility_date'], ['エントリ', 'main_module'], ['使用量モデル', 'usage_model'], ['ログ', 'observability.enabled']],
  cloudflare_worker: [['名前', 'name'], ['ログ', 'observability.enabled'], ['workers.dev', 'subdomain.enabled']],
  cloudflare_workers_kv_namespace: [['名前', 'title']],
  cloudflare_r2_bucket: [['場所', 'location'], ['ストレージクラス', 'storage_class'], ['管轄', 'jurisdiction']],
  cloudflare_d1_database: [['名前', 'name'], ['リージョン', 'primary_location_hint']],
  cloudflare_queue: [['名前', 'queue_name']],
  cloudflare_hyperdrive_config: [['接続先', 'origin.host'], ['ポート', 'origin.port'], ['データベース', 'origin.database'], ['方式', 'origin.scheme']],
  cloudflare_pages_project: [['本番ブランチ', 'production_branch'], ['ドメイン', 'subdomain']],
  cloudflare_load_balancer: [['ホスト名', 'name'], ['振り分け', 'steering_policy'], ['プロキシ', 'proxied']],
  cloudflare_load_balancer_pool: [['最小の正常数', 'minimum_origins'], ['有効', 'enabled']],
  cloudflare_spectrum_application: [['プロトコル', 'protocol'], ['ホスト名', 'dns.name']],
  cloudflare_zero_trust_tunnel_cloudflared: [['名前', 'name'], ['構成の管理', 'config_src']],
  cloudflare_zero_trust_access_application: [['種類', 'type'], ['ドメイン', 'domain'], ['セッション', 'session_duration']],
  cloudflare_zero_trust_access_service_token: [['名前', 'name'], ['期間', 'duration']],
  cloudflare_api_token: [['名前', 'name'], ['状態', 'status'], ['有効期限', 'expires_on']],
  cloudflare_account_token: [['名前', 'name'], ['状態', 'status'], ['有効期限', 'expires_on']],
  cloudflare_account_member: [['メール', 'email'], ['状態', 'status']],
  cloudflare_ruleset: [['フェーズ', 'phase'], ['種類', 'kind']],
  cloudflare_waiting_room: [['ホスト', 'host'], ['新規の上限（毎分）', 'new_users_per_minute'], ['同時の上限', 'total_active_users']],
  cloudflare_turnstile_widget: [['モード', 'mode'], ['ドメイン', 'domains']],
  cloudflare_certificate_pack: [['種類', 'type'], ['発行元', 'certificate_authority'], ['ホスト', 'hosts']],
  cloudflare_logpush_job: [['データセット', 'dataset'], ['出力先', 'destination_conf'], ['有効', 'enabled']],
  cloudflare_healthcheck: [['種類', 'type'], ['宛先', 'address'], ['間隔（秒）', 'interval']],
});

export function settingsOf(r) {
  const read = (SETTINGS[r.type] ?? []).map(([label, path]) => ({ label, raw: valueAt(r, path) }));
  const settings = settingRows(read.map(({ label, raw }) => [label, raw]));
  const summary = read.find(({ raw }) => ['string', 'number'].includes(typeof raw) && raw !== '');
  return { summary: summary ? String(summary.raw) : '', settings };
}
