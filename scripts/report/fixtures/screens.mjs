import { after, test } from 'node:test';
import { factsOf, modelOf } from '../../../test/support/inputs/input.mjs';
import { goldens } from '../../../test/support/screens/golden.mjs';
import { closeBrowser, openViewer, workerPlan } from '../../../test/support/screens/viewer.mjs';

after(closeBrowser);

const { screens, record, unusedGoldens } = goldens(import.meta.url);
const changed = process.env.REPORT_FIXTURE_VARIANT === 'changed';
const modelWithout = (without) => modelOf(factsOf(workerPlan({ without })));

test('Lambda とキューを見る', screens(async (shoot) => {
  const steady = await openViewer(modelWithout([]), { hash: 'view=unified' });
  await shoot(steady.page, 'steady', '変えていない NW');
  await steady.close();
  const varied = await openViewer(modelWithout(changed ? ['aws_dynamodb_table.events', 'aws_lambda_event_source_mapping.stream'] : []), { hash: 'view=flow' });
  await shoot(varied.page, 'varied', 'テーブルを消した処理フロー');
  if (changed) await shoot(varied.page, 'added', '新しく撮る処理フロー');
  await varied.close();
}));

test('Lambda とキューの索引を記録する', () => {
  const names = (without) => modelWithout(without).views.index.nodes.map((id) => `| ${id} |`);
  record('steady-index', '索引', '変えていない索引', ['| リソース |', '| --- |', ...names([])].join('\n'));
  record('varied-index', '索引', 'テーブルを消した索引', ['| リソース |', '| --- |', ...names(changed ? ['aws_dynamodb_table.events', 'aws_lambda_event_source_mapping.stream'] : [])].join('\n'));
});

test('どのシナリオも撮らない golden が無い', unusedGoldens);
