// The free milk day: once an Islamic month the whole day's milk is given away in
// the locality and nobody is charged.
//
// It falls TEN DAYS AFTER THE EVENING THE NEW MOON IS ANNOUNCED. That evening is
// decided by people looking at the sky, so no calendar can know it. What can be
// known is a near miss: the 11th of the Umm al-Qura month, which ships with the
// runtime, was the right day for most months checked and a day out for the rest.
// So the day is an ESTIMATE until somebody says which evening it was, and nothing
// here ever records or changes milk.

import { RegistryError } from './errors';
import { addDays } from './reproduction';
import type { Db } from './schema';
import type { Provenance } from './types';

const DAYS_AFTER_MOON = 10;
/** How far the announced evening may be from the calendar's. */
const SLACK = 3;
/** The reminder starts this many days before the first evening it can be. */
const NOTICE = 3;

const islamicDay = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', timeZone: 'UTC' });

function isEleventh(on: string): boolean {
  return islamicDay.formatToParts(new Date(`${on}T00:00:00Z`)).find((p) => p.type === 'day')?.value === '11';
}

export interface FreeMilkDay {
  /** The day nobody is charged. */
  on: string;
  /** False while `on` is the calendar's estimate. */
  confirmed: boolean;
  /** The evening somebody confirmed. */
  announced_on: string | null;
  /** The evenings it can be, oldest first: two after a known month, else three. */
  evenings: string[];
}

/** The latest evening saved between two dates. */
function savedBetween(db: Db, from: string, to: string): string | null {
  const row = db
    .prepare(
      `SELECT announced_on FROM registry_moon_announcements
        WHERE announced_on BETWEEN ? AND ? ORDER BY announced_on DESC LIMIT 1`,
    )
    .get(from, to) as { announced_on: string } | undefined;
  return row?.announced_on ?? null;
}

/** One month's free day, from the evening the calendar would have picked. */
function resolve(db: Db, guess: string): FreeMilkDay {
  const saved = savedBetween(db, addDays(guess, -SLACK), addDays(guess, SLACK));
  // A month has 29 or 30 days, so the month before leaves two evenings.
  const last = savedBetween(db, addDays(guess, -30 - SLACK), addDays(guess, -29 + SLACK));
  const evenings = last
    ? [addDays(last, 29), addDays(last, 30)]
    : [addDays(guess, -1), guess, addDays(guess, 1)];
  const first = evenings[0], end = evenings[evenings.length - 1];
  const likely = guess < first ? first : guess > end ? end : guess;
  return {
    on: addDays(saved ?? likely, DAYS_AFTER_MOON),
    confirmed: saved !== null,
    announced_on: saved,
    evenings,
  };
}

/** The evening the calendar would pick for the month `on` is an evening of. */
function guessNear(on: string): string | null {
  for (let i = -SLACK; i <= SLACK; i++)
    if (isEleventh(addDays(on, DAYS_AFTER_MOON + i))) return addDays(on, i);
  return null;
}

/** The free day on or after `on`. */
export function freeMilkDay(db: Db, on: string): FreeMilkDay {
  // Two months ahead is always enough: one may already be past once confirmed.
  for (let i = -SLACK; i <= 62; i++) {
    const day = addDays(on, i);
    if (!isEleventh(day)) continue;
    const found = resolve(db, addDays(day, -DAYS_AFTER_MOON));
    if (found.on >= on) return found;
  }
  throw new Error(`no free milk day found after ${on}`);
}

/**
 * What Today says, or null: nobody takes milk, the next free day is weeks away,
 * or today is that day and its milk is recorded.
 */
export function freeMilkReminder(
  db: Db,
  on: string,
  dispatch: readonly { expected: number; complete: boolean }[],
): FreeMilkDay | null {
  if (dispatch.every((s) => s.expected === 0)) return null;
  const day = freeMilkDay(db, on);
  if (on < addDays(day.evenings[0], -NOTICE)) return null;
  if (day.on === on && dispatch.every((s) => s.complete)) return null;
  return day;
}

/** Whether `on` is a free day, and how surely. */
export function freeMilkOn(db: Db, on: string): 'confirmed' | 'expected' | null {
  const day = freeMilkDay(db, on);
  if (day.on !== on) return null;
  return day.confirmed ? 'confirmed' : 'expected';
}

function assertDate(on: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(on)) || addDays(on, 0) !== on)
    throw new RegistryError('invalid_payload', `announced_on must be a date, YYYY-MM-DD, got '${on}'`, 'announced_on');
}

export interface MoonInput extends Provenance {
  announced_on: string;
}

/** Say which evening it was. Another evening of the same month is replaced. */
export function saveMoon(db: Db, input: MoonInput): FreeMilkDay {
  assertDate(input.announced_on);
  const guess = guessNear(input.announced_on);
  if (guess === null)
    throw new RegistryError(
      'invalid_payload',
      `No new Islamic month begins around ${input.announced_on}, so the moon cannot have been announced then.`,
      'announced_on',
    );
  db.transaction(() => {
    db.prepare(`DELETE FROM registry_moon_announcements WHERE announced_on BETWEEN ? AND ?`).run(
      addDays(input.announced_on, -2 * SLACK),
      addDays(input.announced_on, 2 * SLACK),
    );
    db.prepare(
      `INSERT INTO registry_moon_announcements (announced_on, source_form, recorded_by, recorded_at)
       VALUES (?, ?, ?, ?)`,
    ).run(input.announced_on, input.source_form, input.recorded_by, new Date().toISOString());
  })();
  return resolve(db, guess);
}

/** Take it back: the day is an estimate again. */
export function clearMoon(db: Db, announcedOn: string): FreeMilkDay {
  assertDate(announcedOn);
  db.prepare(`DELETE FROM registry_moon_announcements WHERE announced_on = ?`).run(announcedOn);
  return resolve(db, guessNear(announcedOn) ?? announcedOn);
}
