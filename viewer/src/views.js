// 視点ごとの名前と凡例。凡例の線種は cyStyle.js のエッジのスタイルと対応させている。
// NW とデータの視点は、構成図（統合ビュー）の線のレイヤーにまとめた（モデルには残っていて、レイヤーの元になる）。
export const VIEWS = Object.freeze({
  unified: {
    key: '1',
    // 規則どおりに座標を決める（横 = 段、縦 = 置き場所の帯）。gridLayout.js
    layout: { kind: 'grid' },
    ja: '構成図',
    legend: [],
  },
  iam: {
    key: '2',
    layout: { direction: 'RIGHT', layerGap: 190, nodeGap: 24 },
    ja: 'IAM',
    legend: [
      { kind: 'assume', text: 'AssumeRole' },
      { kind: 'allow', text: '許可' },
      { kind: 'resource-policy', text: 'リソースベースポリシー' },
      { kind: 'allow-broad', text: '全リソース許可' },
    ],
  },
});

export const VIEW_NAMES = Object.keys(VIEWS);

// 統合ビューの線のレイヤー。色は各視点の色（--view-*）を使う
export const LAYERS = Object.freeze({
  network: { label: 'ネットワーク', note: 'SG・ルート' },
  data: { label: '依存' },
  iam: { label: 'IAM 許可' },
});
export const LAYER_NAMES = Object.keys(LAYERS);
// IAM の線は「誰に許可があるか」で、図の上下（処理の順）とは別の軸なので、既定では選んだノードの分だけ出す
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
