// Labour's dates in words (UI_SYSTEM §6.1): "31 Oct 2026", "Oct 2026",
// "1–15 Nov 2026". Labour printed every one as ISO ("2026-10-01 → 2026-10-31").

import { readableParts } from './precision-display';
import { formatPeriodRate } from './money';
import type { PayBenefit, PayTerm } from './types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "31 Oct 2026". */
export function dayText(on: string | null | undefined): string {
  if (!on) return '';
  return readableParts(on.slice(0, 10), 'day').figure;
}

/** "Oct 2026" from "2026-10". */
export function monthText(month: string | null | undefined): string {
  if (!month) return '';
  const [y, m] = month.split('-').map(Number);
  return MONTHS[m - 1] ? `${MONTHS[m - 1]} ${y}` : month;
}

function lastDay(y: number, m: number) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * A pay period in words: "Oct 2026" for a whole month, "1–15 Nov 2026"
 * inside one month, "28 Sep – 3 Oct 2026" across two, a single day alone.
 */
export function periodText(from: string | null | undefined, to: string | null | undefined): string {
  if (!from) return '';
  if (!to || to === from) return dayText(from);
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  if (fy === ty && fm === tm) {
    if (fd === 1 && td === lastDay(ty, tm)) return `${MONTHS[fm - 1]} ${fy}`;
    return `${fd}–${td} ${MONTHS[fm - 1]} ${fy}`;
  }
  if (fy === ty) return `${fd} ${MONTHS[fm - 1]} – ${td} ${MONTHS[tm - 1]} ${ty}`;
  return `${dayText(from)} – ${dayText(to)}`;
}

/** "Since 11 Jul 2026", or "11 Jul 2026 to 3 Oct 2026" once closed. */
export function stintText(started: string, ended: string | null | undefined): string {
  return ended ? `${dayText(started)} to ${dayText(ended)}` : `Since ${dayText(started)}`;
}

/** A person's name, with the identifier only when it says something more. */
export function personLabel(p: { identifier: string; name?: string | null }): { name: string; id: string | null } {
  const name = p.name?.trim();
  if (!name) return { name: p.identifier, id: null };
  return { name, id: name.toLocaleLowerCase() === p.identifier.toLocaleLowerCase() ? null : p.identifier };
}

/**
 * Wheat and flour share one stored kind: the farm named them as one thing, "flour
 * or wheat". This note is what tells them apart, so nobody given wheat reads flour.
 */
export const WHEAT_NOTE = 'wheat';

export function isWheat(b: Pick<PayBenefit, 'kind' | 'note'>): boolean {
  return b.kind === 'flour' && b.note?.trim().toLowerCase() === WHEAT_NOTE;
}

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Whether a once-a-year line falls in a month that `from`..`to` touches. */
export function dueIn(b: PayBenefit, from: string, to: string): boolean {
  if (b.period !== 'year' || b.month === null) return false;
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  // Months from the start of the range to the next time this line is due.
  return (b.month - fm + 12) % 12 <= (ty - fy) * 12 + (tm - fm);
}

/** Whether a pay period starting on `from` falls in the month something is not given. */
export function notIn(exceptMonth: number | null, from: string): boolean {
  return exceptMonth !== null && Number(from.slice(5, 7)) === exceptMonth;
}

function except(month: number | null): string {
  return month === null ? '' : `, except ${MONTH_NAMES[month - 1]}`;
}

/** The cash as agreed: "Rs 25,000.00 / month, except April". */
export function cashLabel(t: Pick<PayTerm, 'cash_minor' | 'cash_period' | 'cash_except_month'>): string {
  return formatPeriodRate(t.cash_minor, t.cash_period) + except(t.cash_except_month);
}

/** What a line is, without how often: "1 maund wheat". */
export function benefitAmount(b: PayBenefit): string {
  const name = b.kind === 'other' ? (b.note ?? 'other') : isWheat(b) ? 'wheat' : b.kind;
  return b.quantity === null ? name : `${b.quantity} ${b.unit} ${name}`;
}

/** One in-kind line as agreed: "1 L milk / day (morning)". Never a rupee value. */
export function benefitLabel(b: PayBenefit): string {
  const often = b.period === 'year' ? `, every ${MONTH_NAMES[(b.month ?? 0) - 1] ?? 'year'}` : ` / ${b.period}${except(b.except_month)}`;
  const amount = benefitAmount(b) + (b.quantity === null ? '' : often);
  return b.note && b.kind !== 'other' && !isWheat(b) ? `${amount} (${b.note})` : amount;
}
