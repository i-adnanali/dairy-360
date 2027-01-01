import type {
  AnalyticsReport,
  AnalyticsBucket,
  Coverage,
  MilkMetrics,
  ProductionRow,
} from "@dairy/shared";
import type { Db } from "./schema";
import type {
  RegistryAnimalRow,
  RegistryMilkingRow,
  LactationRow,
  DispatchRow,
  DestinationRow,
  EngagementRow,
  WagePeriodRow,
} from "./types";
import { lactationCovering } from "./milking";
import { activeOn, expectedIn } from "./destinations";
import { dispatchAmountMinor } from "./dispatch";
import { compare, dayNotes, milkOut, months, takers, unpriced } from "./analytics-milk-out";
import { moneyMonths } from "./analytics-money";
import { statement } from "./ledger";
import { costs, type CostData } from "./analytics-costs";
import { feedList } from "./feed";
import { farmToday, FARM_TZ } from "./time";
import { invalid, pageRows, scalar } from "./pagination";

const sessions = ["morning", "evening"] as const;
export function date(value: string): string {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value ||
    value < "1900-01-01" ||
    value > "9998-12-31"
  )
    invalid("Choose a valid date between 1900 and 9998.");
  return value;
}
export function shift(on: string, days: number): string {
  return new Date(Date.parse(on) + days * 86400000).toISOString().slice(0, 10);
}
export function bounds(view: string, on: string): { from: string; to: string } {
  date(on);
  if (view === "day") return { from: on, to: on };
  if (view === "week") {
    const from = shift(on, -((new Date(on).getUTCDay() + 6) % 7));
    return { from, to: shift(from, 6) };
  }
  if (view === "month") {
    const from = on.slice(0, 7) + "-01";
    const d = new Date(from);
    d.setUTCMonth(d.getUTCMonth() + 1);
    return { from, to: shift(d.toISOString().slice(0, 10), -1) };
  }
  return invalid("view must be day, week or month.");
}
function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = shift(d, 1)) out.push(d);
  return out;
}
function emptyCoverage(): Coverage {
  return {
    expected: 0,
    measured: 0,
    unmeasured: 0,
    notMilked: 0,
    missing: 0,
    pending: 0,
    unexpected: 0,
    uncertain: 0,
    recordingPct: null,
    measurementPct: null,
  };
}
function finishCoverage(c: Coverage): Coverage {
  c.recordingPct = c.expected
    ? (100 * (c.measured + c.unmeasured + c.notMilked)) / c.expected
    : null;
  c.measurementPct = c.expected ? (100 * c.measured) / c.expected : null;
  return c;
}
function combine(cs: Coverage[]): Coverage {
  const out = emptyCoverage();
  for (const c of cs)
    for (const k of [
      "expected",
      "measured",
      "unmeasured",
      "notMilked",
      "missing",
      "pending",
      "unexpected",
      "uncertain",
    ] as const)
      out[k] += c[k];
  return finishCoverage(out);
}
const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export interface AnalyticsData {
  animals: RegistryAnimalRow[];
  milk: RegistryMilkingRow[];
  lactations: LactationRow[];
  dispatch: DispatchRow[];
  destinations: DestinationRow[];
}

/** The first session with a milking ever recorded; null when there is none yet. */
type MilkingStart = Pick<RegistryMilkingRow, "occurred_on" | "session"> | null;

/**
 * Pure domain calculation; a full selected population, never a visible table page.
 *
 * `milkingStart` is where the farm began to record milkings. Before it none is
 * expected, as in milkingReport(): a gap there is not a missing answer. Left out,
 * every session of an animal in milk is expected.
 */
export function calculate(
  data: AnalyticsData,
  from: string,
  to: string,
  session: string,
  today: string,
  milkingStart?: MilkingStart,
): {
  metrics: MilkMetrics;
  buckets: AnalyticsBucket[];
  animals: ProductionRow[];
} {
  const selected = sessions.filter((s) => session === "all" || session === s);
  const lactBy = new Map<string, LactationRow[]>();
  for (const l of data.lactations)
    lactBy.set(l.animal_id, [...(lactBy.get(l.animal_id) ?? []), l]);
  const animalBy = new Map(data.animals.map((a) => [a.id, a]));
  const milkBy = new Map<string, RegistryMilkingRow[]>(),
    dispatchBy = new Map<string, DispatchRow[]>();
  for (const m of data.milk) {
    const k = m.occurred_on + "/" + m.session;
    milkBy.set(k, [...(milkBy.get(k) ?? []), m]);
  }
  for (const d of data.dispatch) {
    const k = d.occurred_on + "/" + d.session;
    dispatchBy.set(k, [...(dispatchBy.get(k) ?? []), d]);
  }
  const destBy = new Map(data.destinations.map((d) => [d.id, d]));
  const animalRows = new Map<string, ProductionRow>();
  const milked = new Set<string>();
  const eligible = new Map<string, number>();
  const animalDays = new Set<string>();
  function animalRow(id: string): ProductionRow {
    let r = animalRows.get(id);
    if (!r) {
      const a = animalBy.get(id);
      r = {
        id,
        identifier: id,
        name: a?.name ?? null,
        tag: a?.tag_no ?? null,
        litres: null,
        coverage: emptyCoverage(),
        eligibleAnimalDays: 0,
      };
      animalRows.set(id, r);
    }
    return r;
  }
  const begun = (on: string, s: string) =>
    milkingStart === undefined ||
    (milkingStart !== null &&
      (on > milkingStart.occurred_on ||
        (on === milkingStart.occurred_on && (s === "evening" || milkingStart.session === "morning"))));
  const buckets: AnalyticsBucket[] = [];
  for (const on of days(from, to)) {
    if (on > today) continue;
    const inMilk = new Map<string, LactationRow>();
    for (const [id, ls] of lactBy) {
      const l = lactationCovering(ls, on);
      if (l) inMilk.set(id, l);
    }
    for (const s of selected) {
      const expected = begun(on, s) ? inMilk : new Map<string, LactationRow>();
      const key = on + "/" + s,
        milk = milkBy.get(key) ?? [],
        out = dispatchBy.get(key) ?? [];
      const byAnimal = new Map(milk.map((m) => [m.animal_id, m]));
      const c = emptyCoverage();
      for (const [id, l] of expected) {
        const a = animalRow(id),
          m = byAnimal.get(id);
        animalDays.add(id + "/" + on);
        c.expected++;
        a.coverage.expected++;
        if (
          l.start_precision !== "day" ||
          (l.end_precision !== null && l.end_precision !== "day")
        ) {
          c.uncertain++;
          a.coverage.uncertain++;
        }
        const k = !m
          ? on === today
            ? "pending"
            : "missing"
          : m.status === "measured"
            ? "measured"
            : m.status === "not_milked"
              ? "notMilked"
              : "unmeasured";
        c[k]++;
        a.coverage[k]++;
      }
      for (const m of milk) {
        const a = animalRow(m.animal_id);
        if (!expected.has(m.animal_id)) {
          c.unexpected++;
          a.coverage.unexpected++;
        }
        if (m.status !== "not_milked") milked.add(m.animal_id);
        if (m.status === "measured")
          a.litres = (a.litres ?? 0) + (m.yield_litres ?? 0);
      }
      const measured = milk.filter((m) => m.status === "measured");
      const produced = measured.length
        ? measured.reduce((n, m) => n + (m.yield_litres ?? 0), 0)
        : c.expected > 0 && c.notMilked === c.expected
          ? 0
          : null;
      const standing = data.destinations.filter(
        (d) => expectedIn(d, s) && activeOn(d, on),
      );
      const answered = new Set(out.map((d) => d.destination_id));
      const dispatchRecorded = standing.filter((d) =>
        answered.has(d.id),
      ).length;
      let sold = 0,
        nonSale = 0,
        sales = 0,
        unpricedLitres = 0;
      const nonSaleByKind: Record<string, number> = {};
      for (const d of out)
        if (d.status === "taken") {
          const dest = destBy.get(d.destination_id);
          if (dest?.billable) {
            sold += d.litres ?? 0;
            if (unpriced(d)) unpricedLitres += d.litres ?? 0;
            else sales += dispatchAmountMinor(d);
          } else {
            nonSale += d.litres ?? 0;
            const kind = dest?.kind ?? "unknown";
            nonSaleByKind[kind] = (nonSaleByKind[kind] ?? 0) + (d.litres ?? 0);
          }
        }
      const dispatched = out.length ? sold + nonSale : null;
      const missing = standing.length - dispatchRecorded;
      const reasons: string[] = [];
      if (c.unmeasured || c.missing) reasons.push("incomplete_production");
      if (c.pending) reasons.push("pending_production");
      if (c.unexpected) reasons.push("unexpected_production");
      if (c.uncertain) reasons.push("approximate_roster_dates");
      if (missing)
        reasons.push(on === today ? "pending_dispatch" : "incomplete_dispatch");
      if (dispatched === null) reasons.push("no_dispatch_records");
      if (produced === null) reasons.push("no_measurements");
      else if (produced === 0) reasons.push("zero_production");
      const difference =
        produced !== null && dispatched !== null ? produced - dispatched : null;
      buckets.push({
        key,
        on,
        session: s,
        coverage: finishCoverage(c),
        produced,
        // No dispatch rows means no answer about where the milk went: a
        // missing record, never "0 L sold".
        sold: out.length ? sold : null,
        nonSale: out.length ? nonSale : null,
        dispatched,
        difference,
        differencePct:
          reasons.length || difference === null
            ? null
            : (100 * difference) / produced!,
        unavailableReasons: reasons,
        dispatchExpected: standing.length,
        dispatchRecorded,
        dispatchMissing: on < today ? missing : 0,
        dispatchPending: on === today ? missing : 0,
        dispatchRows: out.length,
        nonSaleByKind,
        salesMinor: out.length && !unpricedLitres ? sales : null,
        unpricedLitres,
        milkedAnimals: new Set(
          milk.filter((m) => m.status !== "not_milked").map((m) => m.animal_id),
        ).size,
        meanDailyYield: null,
        eligibleAnimalDays: 0,
        excludedAnimalDays: 0,
      });
    }
    if (session === "all")
      for (const id of inMilk.keys()) {
        const ms = sessions.map((s) =>
          (milkBy.get(on + "/" + s) ?? []).find((m) => m.animal_id === id),
        );
        if (ms.every((m) => m?.status === "measured")) {
          const value = ms.reduce((n, m) => n + (m!.yield_litres ?? 0), 0);
          eligible.set(id + "/" + on, value);
          animalRow(id).eligibleAnimalDays++;
        }
      }
  }
  const metrics = aggregate(buckets);
  metrics.milkedAnimals = milked.size;
  metrics.eligibleAnimalDays = eligible.size;
  metrics.excludedAnimalDays = animalDays.size - eligible.size;
  metrics.meanDailyYield = eligible.size
    ? [...eligible.values()].reduce((a, b) => a + b, 0) / eligible.size
    : null;
  const animals = [...animalRows.values()].map((a) => ({
    ...a,
    litres: a.litres === null ? null : round(a.litres),
    coverage: finishCoverage(a.coverage),
  }));
  return { metrics, buckets, animals };
}
export function aggregate(buckets: AnalyticsBucket[]): MilkMetrics {
  const sum = (
    k:
      | "dispatchExpected"
      | "dispatchRecorded"
      | "dispatchMissing"
      | "dispatchPending"
      | "dispatchRows",
  ) => buckets.reduce((n, b) => n + b[k], 0);
  const values = (k: "produced" | "dispatched" | "sold" | "nonSale") => {
    const bs = buckets.filter((b) => b[k] !== null);
    return bs.length ? bs.reduce((n, b) => n + b[k]!, 0) : null;
  };
  const produced = values("produced"),
    dispatched = values("dispatched");
  const reasons = [
    ...new Set(
      buckets.flatMap((b) =>
        b.unavailableReasons.filter((r) => r !== "zero_production"),
      ),
    ),
  ];
  if (!buckets.length) reasons.push("no_records");
  if (produced === 0) reasons.push("zero_production");
  const difference =
    produced !== null && dispatched !== null ? produced - dispatched : null;
  const unpricedLitres = buckets.reduce((n, b) => n + b.unpricedLitres, 0);
  const nonSaleByKind: Record<string, number> = {};
  for (const b of buckets)
    for (const [k, v] of Object.entries(b.nonSaleByKind))
      nonSaleByKind[k] = (nonSaleByKind[k] ?? 0) + v;
  return {
    coverage: combine(buckets.map((b) => b.coverage)),
    produced,
    sold: values("sold"),
    nonSale: values("nonSale"),
    dispatched,
    difference,
    differencePct:
      reasons.length || difference === null
        ? null
        : (100 * difference) / produced!,
    unavailableReasons: reasons,
    dispatchExpected: sum("dispatchExpected"),
    dispatchRecorded: sum("dispatchRecorded"),
    dispatchMissing: sum("dispatchMissing"),
    dispatchPending: sum("dispatchPending"),
    dispatchRows: sum("dispatchRows"),
    nonSaleByKind,
    salesMinor: unpricedLitres
      ? null
      : buckets.some((b) => b.dispatched !== null)
        ? buckets.reduce((n, b) => n + (b.salesMinor ?? 0), 0)
        : null,
    unpricedLitres,
    milkedAnimals: 0,
    meanDailyYield: null,
    eligibleAnimalDays: 0,
    excludedAnimalDays: 0,
  };
}

export function analytics(
  db: Db,
  query: Record<string, unknown>,
  now = new Date(),
): AnalyticsReport {
  const today = farmToday(now),
    on = date(scalar(query.on, today)),
    view = scalar(query.view, "day"),
    session = scalar(query.session, "all");
  if (!["all", ...sessions].includes(session))
    invalid("session must be all, morning or evening.");
  const range = bounds(view, on),
    previous = bounds(view, shift(range.from, -1));
  const currentEnd =
    range.to >= today && view !== "day" ? shift(today, -1) : range.to;
  const comparisonTo = currentEnd < range.from ? null : currentEnd;
  const length = comparisonTo ? days(range.from, comparisonTo).length : 0;
  // A finished period against the whole one before it, however long each is; an
  // unfinished one against as many of its days. Every change is a daily average.
  const previousTo = !length
    ? null
    : comparisonTo === range.to
      ? previous.to
      : [previous.to, shift(previous.from, length - 1)].sort()[0];
  return db.transaction(() => {
    const from = previous.from,
      to = range.to;
    const data: AnalyticsData = {
      animals: db
        .prepare("SELECT * FROM registry_animals")
        .all() as RegistryAnimalRow[],
      lactations: db
        .prepare(
          "SELECT * FROM registry_lactations ORDER BY animal_id, started_on",
        )
        .all() as LactationRow[],
      milk: db
        .prepare(
          "SELECT * FROM registry_milkings WHERE occurred_on BETWEEN ? AND ?",
        )
        .all(from, to) as RegistryMilkingRow[],
      dispatch: db
        .prepare(
          "SELECT * FROM registry_dispatches WHERE occurred_on BETWEEN ? AND ?",
        )
        .all(from, to) as DispatchRow[],
      destinations: (
        db.prepare("SELECT * FROM registry_destinations").all() as any[]
      ).map((d) => ({ ...d, billable: !!d.billable, standing: !!d.standing })),
    };
    const milkingStart = (db
      .prepare(
        "SELECT occurred_on, session FROM registry_milkings ORDER BY occurred_on, CASE session WHEN 'morning' THEN 0 ELSE 1 END LIMIT 1",
      )
      .get() ?? null) as MilkingStart;
    const result = calculate(data, range.from, range.to, session, today, milkingStart);
    const current = comparisonTo
      ? calculate(data, range.from, comparisonTo, session, today, milkingStart)
      : null;
    const earlier = previousTo
      ? calculate(data, previous.from, previousTo, session, today, milkingStart)
      : null;
    const c = current?.metrics ?? null,
      p = earlier?.metrics ?? null;
    const incomplete = (m: MilkMetrics) =>
      !m.coverage.expected ||
      m.coverage.missing +
        m.coverage.pending +
        m.coverage.unmeasured +
        m.coverage.unexpected +
        m.coverage.uncertain >
        0;
    const reason =
      !c || !p
        ? "No completed days to compare."
        : incomplete(c) || incomplete(p)
          ? "Comparison requires complete, exact production records."
          : p.produced === null || p.produced === 0
            ? "No nonzero baseline."
            : null;
    const search = scalar(query.search, "").trim().toLowerCase();
    if (search.length > 100) invalid("Search is limited to 100 characters.");
    const detailOn = scalar(query.detailOn, "");
    if (detailOn) date(detailOn);
    const picked = scalar(query.detailSession, session) || session;
    if (!["all", ...sessions].includes(picked))
      invalid("Invalid detail session.");
    // A picked day is "all" on the chart even when the chart holds one session.
    // The filter wins: its bar and its figures are the same milk.
    const detailSession = session === "all" ? picked : session;
    const detail = detailOn
      ? calculate(data, detailOn, detailOn, detailSession, today, milkingStart)
      : result;
    if (detailOn && (detailOn < range.from || detailOn > range.to))
      invalid("Detail date must be within the selected period.");
    const kind = scalar(query.table, "production");
    if (!["production", "reconciliation"].includes(kind))
      invalid("Unknown analytics table.");
    const prodQuery = kind === "production" ? query : {},
      recQuery = kind === "reconciliation" ? query : {};
    const production = pageRows(
      detail.animals.filter((a) =>
        `${a.identifier} ${a.name ?? ""} ${a.tag ?? ""}`
          .toLowerCase()
          .includes(search),
      ),
      prodQuery,
      {
        identifier: (a, b) => a.identifier.localeCompare(b.identifier),
        litres: (a, b) => (a.litres ?? -1) - (b.litres ?? -1),
      },
      "identifier",
      (a, b) => a.id.localeCompare(b.id),
    );
    const reconciliation = pageRows(
      detail.buckets,
      recQuery,
      {
        date: (a, b) => a.key.localeCompare(b.key),
        difference: (a, b) =>
          (a.difference ?? -Infinity) - (b.difference ?? -Infinity),
      },
      "date",
      (a, b) => a.key.localeCompare(b.key),
    );
    // Explicit session order, not alphabetical morning/evening order.
    if (reconciliation.sort === "date") {
      const ordered = [...detail.buckets].sort(
        (a, b) =>
          (reconciliation.direction === "asc" ? 1 : -1) *
          (a.on.localeCompare(b.on) || (a.session === "morning" ? -1 : 1)),
      );
      reconciliation.items = ordered.slice(
        (reconciliation.page - 1) * reconciliation.pageSize,
        reconciliation.page * reconciliation.pageSize,
      );
    }
    const buckets =
      view === "day"
        ? result.buckets
        : days(range.from, range.to)
            .filter((d) => d <= today)
            .map((d) => {
              const day = result.buckets.filter((b) => b.on === d);
              return {
                key: d,
                on: d,
                session: "all",
                ...aggregate(day),
                missingSessions: {
                  milking: day.filter((b) => b.coverage.missing + b.coverage.pending > 0).map((b) => b.session),
                  dispatch: day.filter((b) => b.dispatchMissing + b.dispatchPending > 0).map((b) => b.session),
                },
              };
            });
    const rowsIn = (a: string, b: string, s: string) =>
      data.dispatch.filter(
        (d) => d.occurred_on >= a && d.occurred_on <= b && (s === "all" || d.session === s),
      );
    const outNow = current && milkOut(current.buckets),
      outBefore = earlier && milkOut(earlier.buckets);
    const change = compare(outNow, outBefore);
    // The months end with today's and do not move with the chosen period.
    const firstMonth = new Date(today.slice(0, 7) + "-01");
    firstMonth.setUTCMonth(firstMonth.getUTCMonth() - 11);
    const monthsFrom = firstMonth.toISOString().slice(0, 10);
    const yearRows = db
      .prepare("SELECT * FROM registry_dispatches WHERE occurred_on BETWEEN ? AND ?")
      .all(monthsFrom, today) as DispatchRow[];
    const yearOf = (session: string) =>
      calculate(
        { ...data, animals: [], lactations: [], milk: [], dispatch: yearRows },
        monthsFrom,
        today,
        session,
        today,
      );
    const year = yearOf(session);
    const spent: CostData = {
      items: feedList(db, "items"),
      purchases: feedList(db, "purchases"),
      crops: feedList(db, "crops"),
      expenses: feedList(db, "expenses"),
      wages: db.prepare("SELECT * FROM registry_wage_periods").all() as WagePeriodRow[],
      engagements: db.prepare("SELECT * FROM registry_engagements").all() as EngagementRow[],
    };
    const monthCosts = (month: string) => {
      const m = bounds("month", month + "-01");
      return costs(spent, m.from, m.to, today).totals;
    };
    const previousDays = previousTo ? days(previous.from, previousTo).length : 0;
    const currentDaily = !c || c.produced === null || !length ? null : c.produced / length,
      previousDaily = !p || p.produced === null || !previousDays ? null : p.produced / previousDays;
    return {
      metricVersion: 5,
      generatedAt: now.toISOString(),
      timezone: FARM_TZ,
      scope: { view, on, ...range, session, inProgress: range.from <= today && range.to >= today, notStarted: range.from > today },
      metrics: result.metrics,
      buckets,
      production,
      reconciliation,
      milkOut: {
        period: milkOut(result.buckets),
        detail: detailOn ? milkOut(detail.buckets) : null,
        takers: takers(
          detailOn
            ? rowsIn(detailOn, detailOn, detailSession)
            : rowsIn(range.from, range.to, session),
          data.destinations,
          detailOn || change.reason
            ? null
            : {
                current: rowsIn(range.from, comparisonTo!, session),
                previous: rowsIn(previous.from, previousTo!, session),
                days: outNow!.days,
                previousDays: outBefore!.days,
              },
        ),
        notes: dayNotes(rowsIn(range.from, range.to, session), data.destinations),
        months: months(year.buckets, today, monthCosts),
        comparison: {
          from: c ? range.from : null,
          to: comparisonTo,
          previousFrom: p ? previous.from : null,
          previousTo,
          ...change,
        },
      },
      costs: costs(spent, detailOn || range.from, detailOn || range.to, today),
      money: moneyMonths(
        data.destinations.filter((d) => d.billable).map((d) => statement(db, d.id)!),
        (session === "all" ? year : yearOf("all")).buckets,
        monthsFrom.slice(0, 7),
        today.slice(0, 7),
      ),
      comparison: {
        from: c ? range.from : null,
        to: comparisonTo,
        previousFrom: p ? previous.from : null,
        previousTo,
        current: c?.produced ?? null,
        previous: p?.produced ?? null,
        currentDays: length,
        previousDays,
        currentDailyAverage: currentDaily,
        previousDailyAverage: previousDaily,
        percent: reason
          ? null
          : (100 * (currentDaily! - previousDaily!)) / previousDaily!,
        reason,
      },
    };
  })();
}
