// What the buyers owed, month by month: for milk, not fodder.
//
// Every balance is the one on the buyer's own statement, so this table, Buyers
// and the month workbook cannot disagree. PURE: no database, no clock.
import type { AnalyticsBucket, MoneyReport } from "@dairy/shared";
import { unpriced } from "./analytics-milk-out";
import { closingAt, type Statement } from "./ledger";

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

/** The month before a YYYY-MM. */
function before(month: string): string {
  const d = new Date(month + "-01");
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

/**
 * `statements` are the billed buyers'. `buckets` cover the same months with both
 * sessions, and only say how many answers are missing.
 */
export function moneyMonths(
  statements: Pick<Statement, "months">[],
  buckets: AnalyticsBucket[],
  firstMonth: string,
  current: string,
): MoneyReport {
  const all = statements.flatMap((s) => s.months);
  const first = all.map((m) => m.month).sort()[0];
  if (!first || first > current) return { months: [], unpriced: 0 };
  const missing = new Map<string, number>();
  for (const b of buckets) missing.set(b.on.slice(0, 7), (missing.get(b.on.slice(0, 7)) ?? 0) + b.dispatchMissing);

  const months: MoneyReport["months"] = [];
  for (let month = current; month >= first && month >= firstMonth; month = before(month)) {
    const own = all.filter((m) => m.month === month),
      paid = own.flatMap((m) => m.payments),
      received = paid.filter((p) => p.method !== "adjustment"),
      start = statements.map((s) => closingAt(s.months, before(month))),
      end = statements.map((s) => closingAt(s.months, month));
    months.unshift({
      month,
      inProgress: month === current,
      owedStartMinor: month === first ? null : sum(start.map((n) => Math.max(n, 0))),
      advanceStartMinor: sum(start.map((n) => Math.max(-n, 0))),
      soldMinor: own.some((m) => m.litres > 0) ? sum(own.map((m) => m.billed_minor)) : null,
      receivedMinor: received.length ? sum(received.map((p) => p.amount_minor)) : null,
      adjustedMinor: sum(paid.filter((p) => p.method === "adjustment").map((p) => p.amount_minor)),
      owedEndMinor: sum(end.map((n) => Math.max(n, 0))),
      advanceEndMinor: sum(end.map((n) => Math.max(-n, 0))),
      unpriced: own.flatMap((m) => m.dispatches).filter(unpriced).length,
      missing: missing.get(month) ?? 0,
    });
  }
  return { months, unpriced: all.flatMap((m) => m.dispatches).filter(unpriced).length };
}
