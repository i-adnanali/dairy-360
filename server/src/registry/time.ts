// Animal registry -- farm-local "today". PURE (no `../db`).
//
// Split into its own module rather than added to project.ts so the pure
// projection core stays a pure FUNCTION of its inputs: project.ts must never
// read a clock, or the rebuild stops being reproducible and invariants 0 and 1
// become unfalsifiable. Reading the clock is a decision the CLI entry points
// make, once, and pass down as `asOf`.
//
// FARM_TZ is duplicated here rather than imported from farm/classify.ts. That
// module's subject is camera events and people; importing it would couple the
// registry to the Farm Monitor classifier for one string, and classify.ts's own
// header makes its DB-freedom a load-bearing property that a registry import
// would put at risk. Extracting a genuinely shared constants module is a
// separate small change and FARM_TZ is the only constant that would qualify.

import { addDays } from './reproduction';

/** Asia/Karachi. Pakistan does not observe DST; the offset is fixed at UTC+5. */
export const FARM_TZ = 'Asia/Karachi';

/**
 * en-CA formats as YYYY-MM-DD with stable field ordering -- the same choice
 * classify.ts makes, for the same reason.
 */
const FARM_DATE_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: FARM_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today's farm-local calendar date, `YYYY-MM-DD`. Never host-local. */
export function farmToday(now: Date = new Date()): string {
  return FARM_DATE_FORMAT.format(now);
}

/**
 * The last day whose sessions are all over, looking from `asOf`.
 *
 * Today is never finished: an evening nobody has entered at noon is not a gap.
 */
export function finishedThrough(asOf: string, today: string = farmToday()): string {
  const yesterday = addDays(today, -1);
  return asOf < yesterday ? asOf : yesterday;
}

/**
 * Wall-clock time of day, farm-local, as `HH:MM:SS`.
 *
 * `hourCycle: 'h23'` rather than `hour12: false`. The two agree on this Node,
 * but they are not the same request: `hour12: false` leaves the cycle to the
 * locale, and for some locale/ICU pairings that resolves to `h24`, which renders
 * midnight as `24:00:00`. Asking for h23 makes 00-23 the contract rather than a
 * property of whichever ICU the host was built with.
 */
const FARM_TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: FARM_TZ,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * A farm-local instant as `YYYY-MM-DDTHHMMSS`, for naming backup files.
 *
 * Farm-local rather than UTC so a snapshot sorts next to the farm day whose
 * records it holds -- at UTC+5 a UTC stamp puts anything entered before 05:00
 * local under the previous date, which is the one property a backup filename
 * must not have.
 *
 * The time part is deliberately UNPUNCTUATED. `HH:MM:SS` is the readable form,
 * but `:` is a path separator on some filesystems and needs quoting in every
 * shell, and these strings exist to become filenames.
 */
export function farmStamp(now: Date = new Date()): string {
  return `${farmToday(now)}T${FARM_TIME_FORMAT.format(now).replace(/:/g, '')}`;
}
