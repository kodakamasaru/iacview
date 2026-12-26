import { exprAt, UNKNOWN, valueAt } from '../../../model/extract/plan/plan.mjs';
import { anyUnknown } from '../../../model/extract/plan/values.mjs';

export { anyUnknown };

export const ACCOUNT_EMAIL = /^(?:serviceAccount:)?([a-z][a-z0-9-]*)@([\w-]+)\.iam\.gserviceaccount\.com$/;

export const projectOfPath = (text) => text.match(/(?:^|\/)projects\/([^/]+)/)?.[1];

export const inProject = (r, project) => !project || typeof r.values.project !== 'string' || r.values.project === project;

export function matchesEmail(account, email) {
  const [, id, project] = email.match(ACCOUNT_EMAIL) ?? [];
  if (!id || account.values.account_id !== id) return false;
  return typeof account.values.project === 'string' ? account.values.project === project : null;
}

export function readAt(r, path, fallback) {
  const keys = path.split('.');
  const unknownAt = keys.findIndex((_, i) => {
    const mask = keys.slice(0, i + 1).reduce((cur, k) => (cur == null ? undefined : cur[k]), r.unknown);
    return mask === true;
  });
  if (unknownAt < 0) return valueAt(r, path) ?? fallback;
  return exprAt(r.expressions, keys.slice(0, unknownAt + 1).join('.')) ? UNKNOWN : fallback;
}
