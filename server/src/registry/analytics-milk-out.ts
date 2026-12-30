// Milk out: what left the milking place, who took it and what it earned.
//
// Everything here is derived from the same buckets the rest of the report uses
// (`calculate` in ./analytics), so the totals, the months, the buyers and the
// day table cannot disagree. PURE: no database, no clock.
//
// This is dispatch, NOT production. It needs no animal and no measured milking.
import type {
  AnalyticsBucket,
  CostTotals,
  DayNote,
  MilkOut,
  MilkOutReport,
  MonthRow,
  TakerRow,
} from "@dairy/shared";
import type { DestinationRow, DispatchRow } from "./types";
import { dispatchAmountMinor } from "./dispatch";

const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Sold milk has a price or it does not; zero-litre rows need none. */
export function unpriced(d: DispatchRow): boolean {
  return (
    d.status === "taken" &&
    !!d.litres &&
    (d.price_minor === null || d.price_minor === undefined || !d.price_unit_litres)
  );
}

export function milkOut(buckets: AnalyticsBucket[]): MilkOut {
  const recorded = buckets.filter((b) => b.dispatched !== null);
  const sum = (bs: AnalyticsBucket[], k: "dispatched" | "sold" | "nonSale" | "salesMinor") =>
    bs.reduce((n, b) => n + (b[k] ?? 0), 0);
  const any = recorded.length > 0;
  const unpricedLitres = recorded.reduce((n, b) => n + b.unpricedLitres, 0);
  const dispatched = sum(recorded, "dispatched"),
    sold = sum(recorded, "sold"),
    sales = any && !unpricedLitres ? sum(recorded, "salesMinor") : null;
  // An average over a half-recorded today would read as a fall in milk.
  const unfinished = new Set(buckets.filter((b) => b.dispatchPending > 0).map((b) => b.on));
  const whole = recorded.filter((b) => !unfinished.has(b.on));
  const days = new Set(whole.map((b) => b.on)).size;
  return {
    dispatched: any ? round(dispatched) : null,
    sold: any ? round(sold) : null,
    nonSale: any ? round(sum(recorded, "nonSale")) : null,
    salesMinor: sales,
    unpricedLitres: round(unpricedLitres),
    averagePriceMinor: sales !== null && sold > 0 ? Math.round(sales / sold) : null,
    soldPct: dispatched > 0 ? (100 * sold) / dispatched : null,
    days,
    litresPerDay: days ? sum(whole, "dispatched") / days : null,
    salesPerDayMinor: days && sales !== null ? Math.round(sum(whole, "salesMinor") / days) : null,
    missing: buckets.reduce((n, b) => n + b.dispatchMissing, 0),
  };
}

const litresBy = (rows: DispatchRow[]) => {
  const out = new Map<string, number>();
  for (const d of rows)
    if (d.status === "taken")
      out.set(d.destination_id, (out.get(d.destination_id) ?? 0) + (d.litres ?? 0));
  return out;
};

/** Buyers by what they paid for, then the unsold milk by litres. */
export function takers(
  rows: DispatchRow[],
  destinations: DestinationRow[],
  compared: { current: DispatchRow[]; previous: DispatchRow[]; days: number; previousDays: number } | null,
): TakerRow[] {
  const total = [...litresBy(rows).values()].reduce((a, b) => a + b, 0);
  const now = compared && litresBy(compared.current),
    before = compared && litresBy(compared.previous);
  const seen = new Set([...rows.map((d) => d.destination_id), ...(before?.keys() ?? [])]);
  const list = destinations
    .filter((d) => seen.has(d.id))
    .map((d) => {
      const own = rows.filter((r) => r.destination_id === d.id && r.status === "taken");
      const litres = own.reduce((n, r) => n + (r.litres ?? 0), 0);
      const sales =
        d.billable && !own.some(unpriced)
          ? own.reduce((n, r) => n + dispatchAmountMinor(r), 0)
          : null;
      return {
        id: d.id,
        name: d.name,
        kind: d.kind,
        billable: d.billable,
        litres: round(litres),
        sharePct: total > 0 ? (100 * litres) / total : null,
        salesMinor: sales,
        salesPct: null as number | null,
        averagePriceMinor: sales !== null && litres > 0 ? Math.round(sales / litres) : null,
        litresPerDay: compared ? (now!.get(d.id) ?? 0) / compared.days : null,
        previousLitresPerDay: compared ? (before!.get(d.id) ?? 0) / compared.previousDays : null,
      };
    })
    .sort(
      (a, b) =>
        Number(b.billable) - Number(a.billable) ||
        (b.salesMinor ?? 0) - (a.salesMinor ?? 0) ||
        b.litres - a.litres ||
        a.name.localeCompare(b.name),
    );
  // One missing price makes every share wrong, so then there are none.
  const buyers = list.filter((t) => t.billable);
  const sales = buyers.reduce((n, t) => n + (t.salesMinor ?? 0), 0);
  if (sales > 0 && buyers.every((t) => t.salesMinor !== null))
    for (const t of buyers) t.salesPct = (100 * t.salesMinor!) / sales;
  return list;
}

/**
 * The recorded reasons behind an unusual day, newest first. Same-reason rows
 * become one note: a free milk day is one fact, not one per buyer.
 */
export function dayNotes(rows: DispatchRow[], destinations: DestinationRow[]): DayNote[] {
  const by = new Map(destinations.map((d) => [d.id, d]));
  const none = new Map<string, DayNote>(),
    occasional = new Map<string, DayNote>();
  for (const d of rows) {
    const dest = by.get(d.destination_id);
    if (!dest) continue;
    if (d.status === "none" && d.reason) {
      const key = d.occurred_on + "/" + d.reason;
      const n = none.get(key) ?? { on: d.occurred_on, names: [], litres: null, text: d.reason };
      if (!n.names.includes(dest.name)) n.names.push(dest.name);
      none.set(key, n);
    } else if (d.status === "taken" && !dest.standing) {
      const key = d.occurred_on + "/" + d.destination_id;
      const n = occasional.get(key) ?? { on: d.occurred_on, names: [dest.name], litres: 0, text: null };
      n.litres = round((n.litres ?? 0) + (d.litres ?? 0));
      if (d.note && !n.text?.includes(d.note)) n.text = n.text ? `${n.text} ${d.note}` : d.note;
      occasional.set(key, n);
    }
  }
  return [...none.values(), ...occasional.values()].sort((a, b) => b.on.localeCompare(a.on));
}

/** Calendar months from the first one with milk or a cost recorded. */
export function months(
  buckets: AnalyticsBucket[],
  today: string,
  costsOf: (month: string) => CostTotals,
): MonthRow[] {
  const by = new Map<string, AnalyticsBucket[]>();
  for (const b of buckets) {
    const m = b.on.slice(0, 7);
    by.set(m, [...(by.get(m) ?? []), b]);
  }
  const rows = [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, bs]) => ({ month, inProgress: month === today.slice(0, 7), ...milkOut(bs), costs: costsOf(month) }));
  const first = rows.findIndex((r) => r.dispatched !== null || r.costs.totalMinor !== null);
  return first < 0 ? [] : rows.slice(first);
}

const change = (now: number | null, before: number | null) =>
  now === null || !before ? null : (100 * (now - before)) / before;

export function compare(
  current: MilkOut | null,
  previous: MilkOut | null,
): Pick<MilkOutReport["comparison"], "litresPct" | "salesPct" | "pricePct" | "soldPoints" | "reason"> {
  const reason =
    !current || !previous
      ? "there is no finished day to compare yet"
      : !previous.days
        ? "no milk was recorded in the period before"
        : !current.days
          ? "this period has no finished day yet"
          : current.missing || previous.missing
            ? "some buyers' answers are missing in one of the two periods"
            : null;
  if (reason) return { litresPct: null, salesPct: null, pricePct: null, soldPoints: null, reason };
  return {
    litresPct: change(current!.litresPerDay, previous!.litresPerDay),
    salesPct: change(current!.salesPerDayMinor, previous!.salesPerDayMinor),
    pricePct: change(current!.averagePriceMinor, previous!.averagePriceMinor),
    soldPoints:
      current!.soldPct === null || previous!.soldPct === null
        ? null
        : current!.soldPct - previous!.soldPct,
    reason: null,
  };
}
