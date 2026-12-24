// What a cell on the week sheet says, and what to make of it. Pure, so the
// rules are tested without a page.

import { shiftDay } from '../today';
import type { MilkingSession, WeekCell } from '../types';

/** A day on the calendar that has already begun. */
export function realDay(on: string, today: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(on) && !Number.isNaN(Date.parse(on)) && shiftDay(on, 0) === on && on <= today;
}

/**
 * The last of the seven days that show `on`. A recent day is shown in the
 * current week, an older one ends its own; anything else is the current week.
 */
export function weekEnd(on: string, today: string): string {
  return realDay(on, today) && on < shiftDay(today, -6) ? on : today;
}

/** Nothing taken. Typed as `n`, shown as a dash. */
export const NOTHING = '–';

export interface Figure {
  status: 'taken' | 'none' | null;
  litres: number | null;
}

/** What was saved, as it is shown in the cell. */
export function savedText(c: WeekCell): string {
  if (c.status === null) return '';
  return c.status === 'none' ? NOTHING : String(c.litres ?? '');
}

/** Typed text as it is kept: a comma is a decimal point, and any `n` is nothing taken. */
export function tidy(typed: string): string {
  const t = typed.trim().replace(',', '.');
  return /^(n|no|none|-)$/i.test(t) ? NOTHING : t;
}

/** The answer in a cell, or null when it is not one. Empty is "no answer". */
export function readFigure(text: string): Figure | null {
  if (text === '') return { status: null, litres: null };
  if (text === NOTHING) return { status: 'none', litres: null };
  // Zero is refused: `n` says nothing was taken, and 0 is usually a slip.
  return /^\d{1,4}(\.\d{1,2})?$/.test(text) && Number(text) > 0
    ? { status: 'taken', litres: Number(text) }
    : null;
}

/** Far enough from usual to ask about: a wrong cell, or a slipped decimal. */
export function unusual(litres: number | null, usual: number | null): boolean {
  if (litres === null || usual === null) return false;
  return (litres > usual * 2 && litres >= usual + 3) || (litres < usual / 2 && litres <= usual - 3);
}

/** A regular buyer nobody has answered for. This evening is not a gap in the morning. */
export function need(c: WeekCell, now: { on: string; session: MilkingSession }): boolean {
  if (!c.expected || c.status !== null) return false;
  return c.occurred_on < now.on || c.session === 'morning' || now.session === 'evening';
}
