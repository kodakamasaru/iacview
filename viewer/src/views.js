const TOP_DOWN = { direction: 'DOWN', layerGap: 56, nodeGap: 48, elk: { 'elk.hierarchyHandling': 'INHERIT', 'elk.separateConnectedComponents': true, 'elk.layered.considerModelOrder.components': 'MODEL_ORDER', 'elk.spacing.componentComponent': 96, 'elk.aspectRatio': 1.6 } };

export const VIEWS = Object.freeze({
  index: {
    key: '1',
    layout: { kind: 'list' },
    ja: '索引',
  },
  unified: {
    key: '2',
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
    layout: { ...TOP_DOWN, layerGap: 130 },
    ja: '権限',
    kinds: { 'runs-as': '権限の利用', allow: '許可', preset: '定義済みの権限', 'resource-policy': 'リソース側の許可', 'allow-broad': '全リソース許可', 'allow-unknown': '対象不明の許可' },
  },
});

export const VIEW_NAMES = Object.keys(VIEWS);

export const PERMISSION_MODES = Object.freeze([
  { key: 'table', label: '表' },
  { key: 'graph', label: '図' },
]);

export const PERMISSION_AXES = Object.freeze([
  { key: 'source', label: '操作者' },
  { key: 'target', label: '操作対象' },
  { key: 'role', label: 'ロール' },
]);
export const PERMISSION_COLUMNS = Object.freeze([...PERMISSION_AXES, { key: 'operation', label: '許可内容' }, { key: 'policy', label: 'ポリシー' }]);

export const LAYERS = Object.freeze({
  network: { label: 'ネットワーク', note: '通信許可・経路' },
  data: { label: '依存' },
  permission: { label: '権限' },
});
export const LAYER_NAMES = Object.keys(LAYERS);
export const DEFAULT_LAYERS = Object.freeze(['network', 'data']);

export const CERTAINTY_LEGEND = Object.freeze([
  { kind: 'fact', text: '実線: 事実' },
  { kind: 'inferred', text: '破線: 推定' },
]);

export const DIFF_LEGEND = Object.freeze([
  { status: 'added', mark: '+', text: '+ 追加' },
  { status: 'removed', mark: '−', text: '− 削除' },
  { status: 'changed', mark: '~', text: '変更（前 → 後）' },
  { status: 'unchanged', text: '変更なし' },
]);
