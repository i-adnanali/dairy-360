// Costs recorded for a period: feed bought, wages earned and crop expenses.
//
// PURE: no database, no clock. Feed counts on the day it was BOUGHT, not the day
// it was fed, and wages are what payroll says was EARNED, not cash handed over.
// Nothing here is estimated: a month whose wages are not entered says so.
import type { CostReport, CostRow, CostTotals } from "@dairy/shared";
import { deliveryDays, type FeedRecord } from "./feed";
import { engagedDuring } from "./people";
import type { EngagementRow, WagePeriodRow } from "./types";

export interface CostData {
  items: FeedRecord[];
  purchases: FeedRecord[];
  crops: FeedRecord[];
  expenses: FeedRecord[];
  wages: WagePeriodRow[];
  engagements: EngagementRow[];
}

const total = (ns: (number | null)[]) => {
  const known = ns.filter((n) => n !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};
const isMonth = (from: string, to: string) =>
  from.endsWith("-01") &&
  to === new Date(Date.UTC(+from.slice(0, 4), +from.slice(5, 7), 0)).toISOString().slice(0, 10);

export function costs(data: CostData, from: string, to: string, today: string): CostReport {
  const month = isMonth(from, to);
  // As in the feed overview: a purchase known only by its month counts where the
  // whole month is in range, and is left out, and said so, in part of one.
  const near = data.purchases.filter((p) => {
    const [first, last] = deliveryDays(p, today);
    return first <= to && last >= from;
  });
  const bought = near.filter((p) => {
    const [first, last] = deliveryDays(p, today);
    return first >= from && last <= to;
  });
  const rows: CostRow[] = [];
  for (const id of new Set(bought.map((p) => String(p.item_id)))) {
    const own = bought.filter((p) => p.item_id === id);
    const priced = own.filter((p) => p.total_minor !== null && p.total_minor !== undefined);
    const units = new Set(own.map((p) => p.unit ?? null));
    const unit = units.size === 1 ? ([...units][0] as string | null) : null;
    // One amount only when every purchase has one, in the same unit.
    const quantity =
      unit !== null && own.every((p) => typeof p.quantity === "number")
        ? Math.round(own.reduce((n, p) => n + Number(p.quantity), 0) * 100) / 100
        : null;
    const amountMinor = total(priced.map((p) => Number(p.total_minor)));
    rows.push({
      kind: "feed",
      id,
      label: String(data.items.find((i) => i.id === id)?.label ?? "Feed"),
      amountMinor,
      count: own.length,
      unpriced: own.length - priced.length,
      quantity,
      unit: quantity === null ? null : unit,
      unitCostMinor:
        quantity && amountMinor !== null && priced.length === own.length
          ? Math.round(amountMinor / quantity)
          : null,
      month: null,
    });
  }
  const spent = data.expenses.filter((e) => String(e.on) >= from && String(e.on) <= to);
  for (const id of new Set(spent.map((e) => String(e.crop_id)))) {
    const own = spent.filter((e) => e.crop_id === id);
    rows.push({
      kind: "crop", id, label: String(data.crops.find((c) => c.id === id)?.label ?? "Crop"),
      amountMinor: total(own.map((e) => Number(e.amount_minor))),
      count: own.length, unpriced: 0, quantity: null, unit: null, unitCostMinor: null, month: null,
    });
  }
  // A month's wage cannot be split over its days without inventing a figure, so
  // a day or a week leaves it out. In a month it belongs to the month it starts in.
  const starting = data.wages.filter((w) => w.from_on >= from && w.from_on <= to);
  const earned = starting.filter((w) => month || w.to_on <= to);
  const wagesLeftOut = data.wages.filter((w) => w.from_on <= to && w.to_on >= from && !earned.includes(w)).length;
  if (earned.length)
    rows.push({
      kind: "wages", id: "wages", label: "Wages",
      amountMinor: total(earned.map((w) => w.amount_minor)),
      count: new Set(earned.map((w) => w.engagement_id)).size,
      unpriced: 0, quantity: null, unit: null, unitCostMinor: null,
      month: earned.map((w) => w.from_on.slice(0, 7)).sort().at(-1)!,
    });
  const until = to < today ? to : today;
  const answered = new Set(earned.filter((w) => w.kind === "wage").map((w) => w.engagement_id));
  // Nobody is owed a wage for a month that has not started.
  const wagesMissing = month && from <= today
    ? data.engagements.filter((e) => e.kind === "permanent" && engagedDuring(e, from, until) && !answered.has(e.id)).length
    : 0;
  rows.sort((a, b) => (b.amountMinor ?? -1) - (a.amountMinor ?? -1) || a.label.localeCompare(b.label));
  const of = (kind: CostRow["kind"]) => total(rows.filter((r) => r.kind === kind).map((r) => r.amountMinor));
  const totals: CostTotals = {
    feedMinor: of("feed"),
    wagesMinor: of("wages"),
    cropsMinor: of("crop"),
    totalMinor: total(rows.map((r) => r.amountMinor)),
    unpriced: rows.reduce((n, r) => n + r.unpriced, 0),
    wagesMissing,
  };
  return { totals, rows, wagesLeftOut, monthOnlyLeftOut: near.length - bought.length };
}
