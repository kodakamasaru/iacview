import { UNKNOWN } from './plan/plan.mjs';

export const PENDING = '未確定';

export const shown = (value) => (value === UNKNOWN || value == null ? PENDING : value);

function settingValue(value, suffix = '') {
  if (value === UNKNOWN || (Array.isArray(value) && value.includes(null))) return { value: PENDING, pending: true };
  if (value == null || value === '') return null;
  if (typeof value === 'boolean') return { value: value ? '有効' : '無効' };
  if (Array.isArray(value)) return value.length ? { value: value.join(', '), items: value } : null;
  return typeof value === 'object' ? null : { value: `${value}${suffix}` };
}

export function settingRows(entries) {
  return entries.flatMap(([label, value, suffix]) => {
    const shown = settingValue(value, suffix);
    return shown ? [{ label, ...shown }] : [];
  });
}
