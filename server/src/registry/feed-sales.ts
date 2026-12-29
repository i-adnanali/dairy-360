// What each fodder buyer owes, and what a crop earned. PURE: no database handle.
//
// Derived on every read and never stored, so a corrected rate, area or payment
// cannot leave a stale total behind. This money is NOT milk money: it never
// reaches registry_payments, a buyer's milk balance or Today's total owed.
import { amountMinor } from "./money";
import type { FeedRecord } from "./feed";

/** Land is measured in acres and sold in kanals. */
export const KANALS_PER_ACRE = 8;

/** What a season's deal comes to, in paisa. A rate is always per ONE kanal. */
export const saleDue = (kanals: number, rate_minor: number): number =>
  amountMinor(kanals, rate_minor, 1);

export interface SaleView extends FeedRecord {
  /** Null until a rate is agreed. Unknown is never zero. */
  due_minor: number | null;
  paid_minor: number;
  /** Positive: owes. Negative: in credit. Null while there is no rate. */
  balance_minor: number | null;
  /** Newest first. */
  payments: FeedRecord[];
}
export interface SalesSummary {
  sales: number;
  /** Sales with no agreed rate: in the kanals, left out of every amount due. */
  unrated: number;
  kanals_sold: number;
  /** Null when the crop's acreage is unknown. */
  kanals_total: number | null;
  kanals_kept: number | null;
  /** Kanals sold beyond what the crop has. */
  kanals_over: number;
  due_minor: number;
  /** All money received, including against a sale with no rate yet. */
  paid_minor: number;
  /** Positive balances only: one buyer's credit does not settle another's debt. */
  owed_minor: number;
  credit_minor: number;
  expense_minor: number;
  /** Due less crop expenses, or null while nothing has a rate. */
  net_minor: number | null;
}

const sum = (ns: number[]): number => ns.reduce((n, x) => n + x, 0);
/** 0.1 + 0.2 kanals is 0.3 kanals. */
const kanals = (n: number): number => Math.round(n * 100) / 100;

/** `sales` and `payments` may be every one saved; only this crop's are used. */
export function cropSales(
  crop: FeedRecord,
  sales: FeedRecord[],
  payments: FeedRecord[],
  expense_minor: number,
): { sales: SaleView[]; summary: SalesSummary } {
  const views = sales
    .filter((s) => s.crop_id === crop.id)
    .map((s): SaleView => {
      const own = payments
        .filter((p) => p.sale_id === s.id)
        .sort((a, b) => String(b.on).localeCompare(String(a.on)));
      const paid_minor = sum(own.map((p) => Number(p.amount_minor)));
      const due_minor =
        s.rate_minor === null
          ? null
          : saleDue(Number(s.kanals), Number(s.rate_minor));
      return {
        ...s,
        due_minor,
        paid_minor,
        balance_minor: due_minor === null ? null : due_minor - paid_minor,
        payments: own,
      };
    });
  const unrated = views.filter((v) => v.due_minor === null).length;
  const balances = views.map((v) => v.balance_minor ?? 0);
  const kanals_sold = kanals(sum(views.map((v) => Number(v.kanals))));
  const kanals_total =
    crop.acreage == null ? null : kanals(Number(crop.acreage) * KANALS_PER_ACRE);
  const left = kanals_total === null ? null : kanals(kanals_total - kanals_sold);
  const due_minor = sum(views.map((v) => v.due_minor ?? 0));
  return {
    sales: views,
    summary: {
      sales: views.length,
      unrated,
      kanals_sold,
      kanals_total,
      kanals_kept: left === null ? null : Math.max(0, left),
      kanals_over: left === null ? 0 : Math.max(0, -left),
      due_minor,
      paid_minor: sum(views.map((v) => v.paid_minor)),
      owed_minor: sum(balances.filter((b) => b > 0)),
      credit_minor: sum(balances.filter((b) => b < 0).map((b) => -b)),
      expense_minor,
      net_minor: views.length > unrated ? due_minor - expense_minor : null,
    },
  };
}
