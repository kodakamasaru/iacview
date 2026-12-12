import { allRefsOf, exprAt, isWritten, UNKNOWN, valueAt } from '../plan.mjs';
import { anyUnknown } from '../values.mjs';

// https://github.com/hashicorp/terraform/blob/main/docs/resource-instance-change-lifecycle.md
// https://github.com/hashicorp/terraform/blob/main/internal/command/jsonplan/plan.go
export const writtenButUnknown = (r, path) => isWritten(r, path) && valueAt(r, path) === UNKNOWN;

export const writtenWithUnknown = (r, path) => isWritten(r, path) && anyUnknown(exprAt(r.unknown, path));

export const unreadText = (r, attr, index) => writtenWithUnknown(r, attr) && !allRefsOf(r.expressions[attr], index).length;
