import { resourcesOfType } from '../../../model/extract/plan/plan.mjs';

const DATA_LOOKUP = Object.freeze({
  aws_ecs_task_definition: { dataKey: 'task_definition', managedKey: 'family' },
  aws_batch_job_definition: { dataKey: 'name', managedKey: 'name' },
});

export function withManagedTwins(addresses, index) {
  return [...new Set(addresses.flatMap((a) => {
    const r = index.get(a);
    const lookup = r?.mode === 'data' ? DATA_LOOKUP[r.type] : null;
    if (!lookup) return [a];
    const key = r.values?.[lookup.dataKey];
    const twins = resourcesOfType(index, r.type).filter((m) => typeof key === 'string' && m.values?.[lookup.managedKey] === key).map((m) => m.address);
    return twins.length ? twins : [a];
  }))];
}
