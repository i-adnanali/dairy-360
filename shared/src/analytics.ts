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
export interface MonthRow extends MilkOut {
  /** YYYY-MM */
  month: string;
  inProgress: boolean;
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
    inProgress: boolean;
  };
  metrics: MilkMetrics;
  buckets: AnalyticsBucket[];
  production: Page<ProductionRow>;
  reconciliation: Page<AnalyticsBucket>;
  milkOut: MilkOutReport;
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
