import { after, test } from 'node:test';
import { factsOf, modelOf } from '../../support/input.mjs';
import { goldens } from '../../support/golden.mjs';
import { closeBrowser, openViewer, workerPlan } from '../../support/viewer.mjs';

after(closeBrowser);

const { screens, unusedGoldens } = goldens(import.meta.url);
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

test('どのシナリオも撮らない golden が無い', unusedGoldens);
