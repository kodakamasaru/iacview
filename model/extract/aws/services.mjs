// 配線の読み方を個別に持たず、書かれた参照から読むサービスの種類（AWS）。行の形は catalog.mjs と同じ。
//   SERVICE_NODES : 図にノードとして出す種類。role を持てる（catalog.mjs の役割）
//   PART_TYPES    : 本体の設定の一部で、ノードにしない種類。詳細パネルの関連リソースに出る
//   CONNECTIONS   : 別のリソースに書かれた配線（links.mjs の tableFlows の表）
export const SERVICE_NODES = Object.freeze({});
export const PART_TYPES = Object.freeze(new Set());
export const CONNECTIONS = Object.freeze([]);
