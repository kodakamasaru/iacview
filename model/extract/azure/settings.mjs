// 種類ごとの「運用で見たい設定値」。値があるものだけ出す。
import { UNKNOWN, valueAt } from '../plan.mjs';

const VM_ROWS = [['サイズ', 'size'], ['管理者', 'admin_username']];
const APP_ROWS = [['HTTPS のみ', 'https_only'], ['VNet 統合', 'virtual_network_subnet_id']];

const ROWS = Object.freeze({
  azurerm_linux_virtual_machine: VM_ROWS,
  azurerm_windows_virtual_machine: VM_ROWS,
  azurerm_linux_web_app: APP_ROWS,
  azurerm_windows_web_app: APP_ROWS,
  azurerm_virtual_network: [['アドレス空間', 'address_space']],
  azurerm_storage_account: [['レプリケーション', 'account_replication_type'], ['階層', 'account_tier']],
  azurerm_kubernetes_cluster: [['バージョン', 'kubernetes_version'], ['SKU', 'sku_tier']],
  azurerm_key_vault: [['SKU', 'sku_name'], ['消去保護', 'purge_protection_enabled']],
  azurerm_mssql_server: [['バージョン', 'version']],
  azurerm_postgresql_flexible_server: [['バージョン', 'version'], ['SKU', 'sku_name']],
  azurerm_service_plan: [['SKU', 'sku_name'], ['OS', 'os_type']],
});

function setting(label, value) {
  if (value === UNKNOWN || (Array.isArray(value) && value.includes(null))) return { label, value: '未確定', pending: true };
  if (value == null || value === '') return null;
  if (typeof value === 'boolean') return { label, value: value ? '有効' : '無効' };
  return Array.isArray(value) ? (value.length ? { label, value: value.join(', '), items: value } : null) : { label, value: String(value) };
}

/** @returns {{ summary: string, settings: Array<{ label: string, value: string }> }} */
export function settingsOf(resource) {
  const rows = ROWS[resource.type] ?? [];
  return { summary: '', settings: rows.map(([label, path]) => setting(label, valueAt(resource, path))).filter(Boolean) };
}
