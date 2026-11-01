// 視点ごとの名前と線の種類の呼び方。
// NW とデータの視点は、構成図（統合ビュー）の線のレイヤーにまとめた（モデルには残っていて、レイヤーの元になる）。
export const VIEWS = Object.freeze({
  unified: {
    key: '1',
    // 規則どおりに座標を決める（横 = 段、縦 = 置き場所の帯）。gridLayout.js
    layout: { kind: 'grid' },
    ja: '構成図',
  },
  flow: {
    key: '2',
    // 縦 = 線の順番（層を持たない）。つながっていない塊は別々に並べる
    layout: { direction: 'DOWN', layerGap: 56, nodeGap: 48, elk: { 'elk.hierarchyHandling': 'INHERIT', 'elk.separateConnectedComponents': true, 'elk.layered.considerModelOrder.components': 'MODEL_ORDER', 'elk.spacing.componentComponent': 96, 'elk.aspectRatio': 1.6 } },
    ja: '処理フロー',
    kinds: { flow: '依存' },
  },
  permission: {
    key: '3',
    layout: { direction: 'RIGHT', layerGap: 190, nodeGap: 24 },
    ja: '権限',
    kinds: { assume: '権限の主体', allow: '許可', 'resource-policy': 'リソースベースポリシー', 'allow-broad': '全リソース許可' },
  },
});

export const VIEW_NAMES = Object.keys(VIEWS);

// 統合ビューの線のレイヤー。色は各視点の色（--view-*）を使う
export const LAYERS = Object.freeze({
  network: { label: 'ネットワーク', note: '通信許可・経路' },
  data: { label: '依存' },
  permission: { label: '権限' },
});
export const LAYER_NAMES = Object.keys(LAYERS);
// 権限の線は「誰に許可があるか」で、図の上下（処理の順）とは別の軸なので、既定では出さない
export const DEFAULT_LAYERS = Object.freeze(['network', 'data']);

// 線種の凡例はどの視点でも共通（線種は「事実か推定か」だけを表す。cyStyle.js）
export const CERTAINTY_LEGEND = Object.freeze([
  { kind: 'fact', text: '実線: 事実' },
  { kind: 'inferred', text: '破線: 推定' },
]);

// 差分モードの凡例（2つの時点を比べたモデルのとき）。色は --diff-*
export const DIFF_LEGEND = Object.freeze([
  { status: 'added', text: '+ 追加' },
  { status: 'removed', text: '− 削除' },
  { status: 'changed', text: '変更（前 → 後）' },
  { status: 'unchanged', text: '変更なし' },
]);
