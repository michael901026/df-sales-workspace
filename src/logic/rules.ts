/**
 * Permission and editing rules in one place, so UI and data layer agree.
 * Ported from reference/v2-source/js/rules.js.
 */
import { config } from './config';
import type { Row, User } from './types';

const R = config.rules;

export interface Check {
  ok: boolean;
  reason?: string;
}

/** {year, month(0-11)} of the last locked month. */
export function lockPoint(): { year: number; month: number } {
  if (R.lockThrough) {
    const [y, m] = R.lockThrough.split('-').map(Number);
    return { year: y, month: m - 1 };
  }
  // Spec: lock through the current month, Bangkok time (UTC+7), regardless of where the app runs.
  const bangkok = new Date(Date.now() + 7 * 3600 * 1000);
  return { year: bangkok.getUTCFullYear(), month: bangkok.getUTCMonth() };
}

export function isMonthLocked(year: number, m: number): boolean {
  const lp = lockPoint();
  if (year < lp.year) return true;
  if (year > lp.year) return false;
  return m <= lp.month;
}

export function isAdmin(user: User | null | undefined): boolean {
  return !!user && user.role === 'admin';
}

/** Viewers can look at everything but change nothing. */
export function isViewer(user: User | null | undefined): boolean {
  return !!user && user.role === 'viewer';
}

export function ownsRow(user: User, row: Pick<Row, 'pic'>): boolean {
  return isAdmin(user) || !R.salesEditOwnRowsOnly || row.pic === user.name;
}

/** Can this user change the quantity of row in month m? */
export function canEditQty(user: User, row: Row | null | undefined, m: number): Check {
  if (isViewer(user)) return { ok: false, reason: 'You have view-only access' };
  if (!row || row.status === 'rejected') return { ok: false, reason: 'Row was rejected' };
  if (row.priority === R.lastRoundLabel) return { ok: false, reason: 'Last Round is reference data' };
  if (isMonthLocked(row.year, m)) return { ok: false, reason: 'Month is locked (actuals / current month)' };
  const editablePriority =
    (R.editablePriorities as string[]).includes(row.priority) || (row.origin === 'added' && isAdmin(user));
  if (!editablePriority) return { ok: false, reason: `${row.priority} rows come from SAP and are read-only` };
  if (!ownsRow(user, row)) return { ok: false, reason: `Only ${row.pic} or an admin can edit this row` };
  return { ok: true };
}

export function canReassignPic(user: User, row: Row | null | undefined): boolean {
  if (isViewer(user) || !row || row.status === 'rejected' || row.priority === R.lastRoundLabel) return false;
  return isAdmin(user) || ownsRow(user, row);
}

export function allowedAddPriorities(user: User): string[] {
  if (isViewer(user)) return [];
  return isAdmin(user) ? [...R.adminCanAddPriorities] : [...R.salesCanAddPriorities];
}

export function needsApproval(user: User): boolean {
  return R.requireApproval && !isAdmin(user);
}
