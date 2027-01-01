/** Versioned read contracts shared by dashboards and future report adapters. */
export interface Coverage {
  expected: number;
  measured: number;
  unmeasured: number;
  notMilked: number;
  missing: number;
  pending: number;
  unexpected: number;
  uncertain: number;
  recordingPct: number | null;
  measurementPct: number | null;
}
export interface MilkMetrics {
  coverage: Coverage;
  produced: number | null;
  /** Null when no dispatch was recorded: missing, not zero. */
  sold: number | null;
  nonSale: number | null;
  dispatched: number | null;
  difference: number | null;
  differencePct: number | null;
  unavailableReasons: string[];
  dispatchExpected: number;
  dispatchRecorded: number;
  dispatchMissing: number;
  dispatchPending: number;
  dispatchRows: number;
  nonSaleByKind: Record<string, number>;
  /**
   * What the sold milk is worth, in paisa, at the price saved with each row.
   * Null when no dispatch was recorded, and null when any sold milk has no
   * price: a sum that leaves some out is not the period's sales.
   */
  salesMinor: number | null;
  /** Sold litres with no price saved. More than zero is why sales are missing. */
  unpricedLitres: number;
  milkedAnimals: number;
  meanDailyYield: number | null;
  eligibleAnimalDays: number;
  excludedAnimalDays: number;
}
export interface AnalyticsBucket extends MilkMetrics {
  key: string;
  on: string;
  session: string;
  /**
   * On a whole-day bucket, which sessions still have milking or dispatch
   * answers to record, so a "Still to record" link opens only those. Absent
   * on a single-session bucket, whose own `session` already says it.
   */
  missingSessions?: { milking: string[]; dispatch: string[] };
}
export interface ProductionRow {
  id: string;
  identifier: string;
  name: string | null;
  tag: string | null;
  litres: number | null;
  coverage: Coverage;
  eligibleAnimalDays: number;
}
export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  sort: string;
  direction: string;
}
/** Milk out and what it earned, over one range. Averages use whole days only. */
export interface MilkOut {
  dispatched: number | null;
  sold: number | null;
  nonSale: number | null;
  salesMinor: number | null;
  unpricedLitres: number;
  /** Sales over sold litres, in paisa, rounded for display. */
  averagePriceMinor: number | null;
  /** Percent of the milk out that was sold. */
  soldPct: number | null;
  /** Days with a dispatch recorded, leaving out today while it is unfinished. */
  days: number;
  litresPerDay: number | null;
  salesPerDayMinor: number | null;
  /** Regular buyers' answers not recorded for past sessions. */
  missing: number;
}
/** One destination's share of the period: a buyer, the house, staff. */
export interface TakerRow {
  id: string;
  name: string;
  kind: string;
  billable: boolean;
  litres: number;
  /** Percent of all milk out in the period. */
  sharePct: number | null;
  salesMinor: number | null;
  /** Percent of the period's sales. Null for unsold milk or when a price is missing. */
  salesPct: number | null;
  averagePriceMinor: number | null;
  /** Litres a day over the two compared ranges. Null without a comparison. */
  litresPerDay: number | null;
  previousLitresPerDay: number | null;
}
/** What was recorded as spent in a range. Null means nothing recorded, never zero. */
export interface CostTotals {
  /** Feed bought in the range, including transport. */
  feedMinor: number | null;
  /** Wages earned, as entered in payroll; not cash paid. */
  wagesMinor: number | null;
  cropsMinor: number | null;
  totalMinor: number | null;
  /** Feed purchases with no price saved, which the sums leave out. */
  unpriced: number;
  /** Salaried people with no wage entered. Counted for whole months only. */
  wagesMissing: number;
}
export interface CostRow {
  kind: "feed" | "wages" | "crop";
  /** The feed item or the crop. */
  id: string;
  label: string;
  amountMinor: number | null;
  /** Purchases, crop expenses, or people paid. */
  count: number;
  unpriced: number;
  /** Null when an amount is unknown or the units differ. */
  quantity: number | null;
  unit: string | null;
  unitCostMinor: number | null;
  /** YYYY-MM the wages are for, the latest when there are several; null for other costs. */
  month: string | null;
}
export interface CostReport {
  totals: CostTotals;
  /** Largest first. */
  rows: CostRow[];
  /** Wage periods that reach outside a day or a week, so are not in it. */
  wagesLeftOut: number;
  /** Purchases known only by month, outside a range that holds part of it. */
  monthOnlyLeftOut: number;
}
export interface MonthRow extends MilkOut {
  /** Both sessions, whatever the session filter: a cost has no session. */
  costs: CostTotals;
  /** YYYY-MM */
  month: string;
  inProgress: boolean;
}
/**
 * What the buyers owed over one month, for milk. In paisa.
 *
 * Owed adds up the buyers who owe. One who paid in advance is stated apart and
 * never taken off: an advance does not settle what another buyer owes.
 */
export interface MoneyMonth {
  /** YYYY-MM */
  month: string;
  inProgress: boolean;
  /** Null when nothing is recorded before this month. */
  owedStartMinor: number | null;
  advanceStartMinor: number;
  /** Null when no sale is recorded. */
  soldMinor: number | null;
  /** Cash and bank. Null when no payment is recorded. */
  receivedMinor: number | null;
  /** Agreed changes with no money in them; above zero lowers what is owed. */
  adjustedMinor: number;
  owedEndMinor: number;
  advanceEndMinor: number;
  /** Sales with no price saved, which count as nothing here. */
  unpriced: number;
  /** Regular buyers' answers not recorded for past sessions. */
  missing: number;
}
export interface MoneyReport {
  /** Up to twelve calendar months, oldest first, ending with the current one. */
  months: MoneyMonth[];
  /** Every sale with no price, also before those months: each makes what is owed too low. */
  unpriced: number;
}
/** Why a day's milk differs: a recorded reason, or milk to an occasional taker. */
export interface DayNote {
  on: string;
  /** Who took none, or who took the occasional milk. */
  names: string[];
  /** Litres for an occasional taker; null for a "took none" reason. */
  litres: number | null;
  text: string | null;
}
export interface MilkOutReport {
  /** The whole period. */
  period: MilkOut;
  /** The picked day or session; null when none is picked. */
  detail: MilkOut | null;
  /** Follows the pick: that day or session, or the whole period. */
  takers: TakerRow[];
  notes: DayNote[];
  /** Up to twelve calendar months, oldest first, ending with the current one. */
  months: MonthRow[];
  comparison: {
    from: string | null;
    to: string | null;
    previousFrom: string | null;
    previousTo: string | null;
    /** Percent change per day, so months of 30 and 31 days compare fairly. */
    litresPct: number | null;
    salesPct: number | null;
    pricePct: number | null;
    /** Change in the sold share, in percentage points. */
    soldPoints: number | null;
    /** Why there is no comparison, in words. */
    reason: string | null;
  };
}
export interface AnalyticsReport {
  metricVersion: number;
  generatedAt: string;
  timezone: string;
  scope: {
    view: string;
    on: string;
    from: string;
    to: string;
    session: string;
    /** The period holds today. */
    inProgress: boolean;
    /** The whole period is after today, so nothing in it is missing. */
    notStarted: boolean;
  };
  metrics: MilkMetrics;
  buckets: AnalyticsBucket[];
  production: Page<ProductionRow>;
  reconciliation: Page<AnalyticsBucket>;
  milkOut: MilkOutReport;
  /** Follows the pick: that day, or the whole period. Never split by session. */
  costs: CostReport;
  /** Both sessions, whatever the filter or the chosen period: a payment has neither. */
  money: MoneyReport;
  /** Measured production against the previous period. */
  comparison: {
    from: string | null;
    to: string | null;
    previousFrom: string | null;
    previousTo: string | null;
    current: number | null;
    previous: number | null;
    currentDays: number;
    previousDays: number;
    currentDailyAverage: number | null;
    previousDailyAverage: number | null;
    percent: number | null;
    reason: string | null;
  };
}
