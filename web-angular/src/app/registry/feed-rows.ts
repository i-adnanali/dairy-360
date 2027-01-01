// The Feed overview's two readings of one range: what each feed is, and how
// the days went.
//
// The overview used to be grouped by kind of record, so one feed's cost, its
// kilos and the days it was fed stood in three sections. Here every feed is one
// row: an own crop, or an item that was bought or came from elsewhere. An item
// fed from a crop AND bought in is two rows, because those are two supplies.
// No amount is counted twice: a crop's row holds only its expenses, an item's
// only its purchases.

import { feedApproxDate, feedDay, feedLabel, kanals } from './feed-format';
import { type FeedDay, type FeedLine, type FeedOverview, type FeedRecord, type SalesSummary } from './feed-model';
import { givenToLine } from './feed-recipients';
import { formatMinor } from './money';

export interface FeedRow {
  key: string;
  label: string;
  /** An own crop has its own page; a bought item does not. */
  cropId: string | null;
  source: string;
  daysFed: number;
  /** Who it was given to on those days; empty when it was not fed. */
  givenTo: string;
  bought: string;
  boughtNote: string;
  cost: string;
  costNote: string;
  /** False where there is no amount to read as a figure. */
  costKnown: boolean;
  latest: string;
  latestNote: string;
}

const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** What a crop sold for and what is still owed; an unagreed rate is never Rs 0. */
export function soldLine(s: SalesSummary): string {
  if (s.unrated === s.sales) return `${kanals(s.kanals_sold)} sold · rate not agreed`;
  const line = `${formatMinor(s.due_minor)} sold · ${formatMinor(s.owed_minor)} owed`;
  return s.unrated ? `${line} · ${s.unrated} without a rate` : line;
}

/** Each day these lines were fed, with the groups they name. */
function givenTo(days: readonly FeedDay[], counts: (l: FeedLine) => boolean): string {
  const fed = new Map<string, Set<string>>();
  for (const d of days)
    for (const l of d.summary?.lines ?? [])
      if (counts(l)) fed.set(d.on, (fed.get(d.on) ?? new Set<string>()).add(l.recipients));
  return givenToLine(fed);
}

function cropRow(c: FeedRecord, o: FeedOverview): FeedRow {
  const here = c.expense_in_range_minor ?? 0, ever = c.expense_minor ?? 0;
  return {
    key: c.id,
    label: c.label,
    cropId: c.id,
    source: `Own crop, ${c.acreage === null || c.acreage === undefined ? 'acres unknown' : count(c.acreage, 'acre')}`,
    givenTo: givenTo(o.days, (l) => l.sources.some((s) => s.kind === 'crop' && s.ref_id === c.id)),
    daysFed: (c.supply_days ?? []).filter((on) => on >= o.from && on <= o.to).length,
    bought: '–',
    boughtNote: '',
    // Nothing entered is not a free crop.
    cost: here ? formatMinor(here) : ever ? 'None in these dates' : 'None entered',
    costNote: ever !== here ? `${formatMinor(ever)} all time` : '',
    costKnown: here > 0,
    latest: c.archived ? 'Archived' : feedLabel(c.status),
    latestNote: c.sales_summary?.sales ? soldLine(c.sales_summary) : '',
  };
}

const CROP_ORDER = ['cutting', 'growing'];
const cropRank = (c: FeedRecord) => (c.archived ? 3 : CROP_ORDER.includes(c.status) ? CROP_ORDER.indexOf(c.status) : 2);

/** A crop that is over stays only while it has something to say about these dates, or money owed. */
function cropShown(c: FeedRecord, o: FeedOverview): boolean {
  return (
    (!c.archived && c.status !== 'finished') ||
    (c.supply_days ?? []).some((on) => on >= o.from && on <= o.to) ||
    (c.expense_in_range_minor ?? 0) > 0 ||
    (c.sales_summary?.owed_minor ?? 0) > 0
  );
}

/** Days each item was fed from something other than an own crop, and whether any of it was bought. */
function otherSupply(days: readonly FeedDay[]): Map<string, { days: Set<string>; bought: boolean }> {
  const found = new Map<string, { days: Set<string>; bought: boolean }>();
  for (const d of days)
    for (const line of d.summary?.lines ?? []) {
      const kinds = line.sources.map((s) => s.kind).filter((k) => k !== 'crop');
      if (!kinds.length) continue;
      const seen = found.get(line.item_id) ?? { days: new Set<string>(), bought: false };
      seen.days.add(d.on);
      seen.bought ||= kinds.some((k) => k === 'purchase' || k === 'purchased');
      found.set(line.item_id, seen);
    }
  return found;
}

/** Every feed in the range, own crops first, then the rest by how often they were fed. */
export function feedRows(o: FeedOverview, itemName: (id: string) => string): FeedRow[] {
  const crops = o.crops
    .filter((c) => cropShown(c, o))
    .sort((a, b) => cropRank(a) - cropRank(b) || a.label.localeCompare(b.label))
    .map((c) => cropRow(c, o));

  const supply = otherSupply(o.days);
  const ids = new Set([...supply.keys(), ...o.quantities.map((q) => q.item_id)]);
  const others = [...ids].map((id): FeedRow => {
    const groups = o.quantities.filter((q) => q.item_id === id);
    const fed = supply.get(id);
    const sum = (pick: (q: FeedOverview['quantities'][number]) => number) => groups.reduce((n, q) => n + pick(q), 0);
    const cost = sum((q) => q.cost_minor), unpriced = sum((q) => q.unknown_costs), unmeasured = sum((q) => q.unmeasured);
    const measured = groups.filter((q) => q.quantity > 0);
    const last = [...groups].sort((a, b) => (a.latest.on < b.latest.on ? 1 : -1))[0];
    const priced = cost > 0 || (groups.length > 0 && !unpriced);
    return {
      key: id,
      label: itemName(id),
      cropId: null,
      source: groups.length || fed?.bought ? 'Bought in' : 'Source not known',
      givenTo: givenTo(o.days, (l) => l.item_id === id && l.sources.some((s) => s.kind !== 'crop')),
      daysFed: fed?.days.size ?? 0,
      bought: !groups.length
        ? 'None in these dates'
        : measured.map((q) => `${Number(q.quantity.toFixed(2))} ${q.unit}`).join(' + ') || 'Not measured',
      boughtNote: measured.length && unmeasured ? `${count(unmeasured, 'purchase')} not measured` : '',
      cost: !groups.length ? '–' : priced ? formatMinor(cost) : 'Cost unknown',
      costNote: priced && unpriced ? `${count(unpriced, 'purchase')} without a price` : '',
      costKnown: priced,
      latest: last
        ? `Bought ${last.latest.on_precision === 'month' ? feedApproxDate(last.latest.on, 'month') : feedDay(last.latest.on)}`
        : '–',
      latestNote: last?.latest.quantity ? `${last.latest.quantity} ${last.unit}` : '',
    };
  });
  others.sort((a, b) => b.daysFed - a.daysFed || a.label.localeCompare(b.label));
  return [...crops, ...others];
}

/** The recorded total for the range. Nothing priced is "unknown" and nothing entered is "none", never Rs 0.00. */
export function feedTotal(o: FeedOverview): string {
  const known = o.purchase_cost_minor + o.expense_cost_minor;
  if (known) return formatMinor(known);
  return o.unknown_costs ? 'Cost unknown' : 'None entered';
}

/** What the total leaves out, one sentence each. */
export function totalGaps(o: FeedOverview): string[] {
  const gaps: string[] = [];
  const bare = o.crops.filter((c) => cropShown(c, o) && !c.expense_minor).map((c) => c.label).sort();
  if (bare.length)
    gaps.push(`No cost is entered yet for ${bare.length > 1 ? `${bare.slice(0, -1).join(', ')} and ${bare.at(-1)}` : bare[0]}.`);
  if (o.unknown_costs) gaps.push(`${count(o.unknown_costs, 'purchase')} with an unknown total, not included.`);
  const n = o.month_only_left_out;
  if (n)
    gaps.push(
      `${n} ${n === 1 ? 'purchase known only by its month' : 'purchases known only by their month'} left out: these dates cover part of that month.`,
    );
  return gaps;
}

// ---------------------------------------------------------------- the days

/** Days up to today: one still to come is not a missing record. */
const past = (o: FeedOverview, today: string) => o.days.filter((d) => d.on <= today);

/** How the range went, in one or two sentences. */
export function feedingSummary(o: FeedOverview, today: string): string {
  const days = past(o, today), done = days.filter((d) => d.summary);
  if (!days.length) return 'These dates have not come yet.';
  if (!done.length) return 'No day is recorded in these dates.';
  const pending = days.some((d) => d.on === today && !d.summary);
  const all = done.length === days.length;
  const recorded = all
    ? days.length === 1 ? 'This day is recorded.' : `All ${days.length} days are recorded.`
    : pending && done.length === days.length - 1
      ? `${done.length === 1 ? 'The day before today is' : `All ${done.length} days before today are`} recorded. Today is not recorded yet.`
      : `${done.length} of ${days.length} days are recorded.${pending ? ' Today is not recorded yet.' : ''}`;
  const enough = done.filter((d) => d.summary!.assessment === 'enough').length;
  const supply = !enough
    ? ''
    : enough === done.length
      ? done.length === 1 ? 'Fresh fodder was enough.' : `Fresh fodder was enough ${all ? 'every day' : 'on every recorded day'}.`
      : `Fresh fodder was enough on ${enough} of them.`;
  const bought = o.purchased_days ? `Fresh fodder was bought in on ${count(o.purchased_days, 'day')}.` : '';
  return [recorded, supply, bought].filter(Boolean).join(' ');
}

const EXCEPTIONS: [string, (r: FeedRecord) => boolean][] = [
  ['Not enough fodder', (r) => r.assessment === 'short'],
  ['More than enough', (r) => r.assessment === 'surplus'],
  ['Supply not known', (r) => r.assessment === 'unknown'],
  ['No fresh fodder given', (r) => r.assessment === 'not_applicable'],
  ['Partly recorded', (r) => r.completeness === 'partial'],
];

/** The recorded days worth opening, newest first. An ordinary day is in none of these. */
export function dayExceptions(o: FeedOverview): { label: string; days: string[] }[] {
  return EXCEPTIONS.map(([label, is]) => ({
    label,
    days: o.days.filter((d) => d.summary && is(d.summary)).map((d) => d.on).sort().reverse(),
  })).filter((e) => e.days.length);
}

export type DayState = 'recorded' | 'short' | 'partial' | 'missing';
export interface CalendarDay { on: string; number: number; state: DayState; title: string }
export interface CalendarMonth { key: string; label: string; days: CalendarDay[] }
/** Longer ranges show their last months; the Days list has them all. */
export const CALENDAR_MONTHS = 12;

const STATE_WORDS: Record<DayState, string> = {
  recorded: 'recorded', short: 'recorded, not enough fodder', partial: 'partly recorded', missing: 'not recorded',
};

export function feedCalendar(o: FeedOverview, today: string): CalendarMonth[] {
  const months = new Map<string, CalendarMonth>();
  for (const d of past(o, today)) {
    const key = d.on.slice(0, 7);
    const month = months.get(key) ?? { key, label: feedApproxDate(d.on, 'month'), days: [] };
    const s = d.summary;
    const state: DayState = !s ? 'missing' : s.assessment === 'short' ? 'short' : s.completeness === 'partial' ? 'partial' : 'recorded';
    month.days.push({ on: d.on, number: Number(d.on.slice(8)), state, title: `${feedDay(d.on)}: ${STATE_WORDS[state]}` });
    months.set(key, month);
  }
  return [...months.values()].slice(-CALENDAR_MONTHS);
}
