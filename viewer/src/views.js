// 視点ごとの名前と線の種類の呼び方。
// NW とデータの視点は、統合ビューの線のレイヤーにまとめた（モデルには残っていて、レイヤーの元になる）。
// 縦 = 線の順番（層を持たない）。つながっていない塊は別々に並べる
const TOP_DOWN = { direction: 'DOWN', layerGap: 56, nodeGap: 48, elk: { 'elk.hierarchyHandling': 'INHERIT', 'elk.separateConnectedComponents': true, 'elk.layered.considerModelOrder.components': 'MODEL_ORDER', 'elk.spacing.componentComponent': 96, 'elk.aspectRatio': 1.6 } };

export const VIEWS = Object.freeze({
  // 図ではなく一覧（main.js の renderIndex）
  index: {
    key: '1',
    layout: { kind: 'list' },
    ja: '索引',
  },
  unified: {
    key: '2',
    // 規則どおりに座標を決める（横 = 段、縦 = 置き場所の帯）。gridLayout.js
    layout: { kind: 'grid' },
    ja: 'NW',
  },
  flow: {
    key: '3',
    layout: TOP_DOWN,
    ja: '処理フロー',
    kinds: { flow: '依存' },
  },
  deploy: {
    key: '4',
    layout: TOP_DOWN,
    ja: 'デプロイ',
    kinds: { flow: '依存', deploy: '成果物' },
  },
  permission: {
    key: '5',
    // 線に許可内容を書くので、段の間を広くとる
    layout: { ...TOP_DOWN, layerGap: 130 },
    ja: '権限',
    kinds: { 'runs-as': '権限の利用', allow: '許可', preset: '定義済みの権限', 'resource-policy': 'リソース側の許可', 'allow-broad': '全リソース許可' },
  },
});

export const VIEW_NAMES = Object.keys(VIEWS);

// 権限の視点の見せ方。全体は 1 つの塊で図では読めないので、既定は表。図は選んだ項目の周りを描く
export const PERMISSION_MODES = Object.freeze([
  { key: 'table', label: '表' },
  { key: 'graph', label: '図' },
]);

// 権限の見方の軸と、表の列
export const PERMISSION_AXES = Object.freeze([
  { key: 'source', label: '操作者' },
  { key: 'target', label: '操作対象' },
  { key: 'role', label: 'ロール' },
]);
export const PERMISSION_COLUMNS = Object.freeze([...PERMISSION_AXES, { key: 'operation', label: '許可内容' }, { key: 'policy', label: 'ポリシー' }]);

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
  { status: 'added', mark: '+', text: '+ 追加' },
  { status: 'removed', mark: '−', text: '− 削除' },
  { status: 'changed', mark: '~', text: '変更（前 → 後）' },
  { status: 'unchanged', text: '変更なし' },
]);
