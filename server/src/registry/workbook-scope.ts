// The month workbook: which days a download covers, and what they still need.
//
// Everything counted here comes from the calculations the screens use, so the
// dialog, the file and the app name the same gaps.
import type { WorkbookCheck } from "@dairy/shared";
import { bounds, shift } from "./analytics";
import { costs, type CostData } from "./analytics-costs";
import { unpriced } from "./analytics-milk-out";
import { allDestinations } from "./destinations";
import { reconcileRange } from "./dispatch";
import { feedHistory, feedList } from "./feed";
import { healthList, type HealthRecord } from "./health";
import { statement } from "./ledger";
import { milkingReport } from "./milking";
import { invalid, scalar } from "./pagination";
import type { Db } from "./schema";
import { allEngagements, allLactations, allPeople, allWagePeriods } from "./store";
import { farmToday, finishedThrough } from "./time";
import type { DatePrecision, DispatchRow, PaymentMethod, RegistryMilkingRow } from "./types";
import { wageStatement } from "./wages";

export interface WorkbookScope extends Omit<WorkbookCheck, "open" | "noRecord"> {
  from: string;
  /** The month's last day, or today for "all". */
  to: string;
  /** The earlier of `to` and today. */
  until: string;
  /** The last day in range whose sessions are all over; null when there is none yet. */
  finished: string | null;
  today: string;
  /** Every YYYY-MM in range. */
  months: string[];
}

const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthOf = (on: string) => on.slice(0, 7);
export const monthName = (month: string) => `${NAMES[+month.slice(5) - 1]} ${month.slice(0, 4)}`;
export const dayName = (on: string) => `${+on.slice(8)} ${NAMES[+on.slice(5, 7) - 1].slice(0, 3)}`;
const lastDay = (month: string) => bounds("month", month + "-01").to;

/** Every month from the first to the last, both included. */
export function monthsBetween(first: string, last: string): string[] {
  const out = [first];
  while (out[out.length - 1] < last) out.push(monthOf(shift(lastDay(out[out.length - 1]), 1)));
  return out;
}

/** The first month with a record that has a month of its own; herd and health history go back further. */
function firstMonth(db: Db, current: string): string {
  const dates = (
    [
      ["registry_dispatches", "occurred_on"],
      ["registry_milkings", "occurred_on"],
      ["registry_payments", "occurred_on"],
      ["registry_wage_periods", "from_on"],
      ["registry_wage_payments", "occurred_on"],
    ] as const
  ).map(([table, column]) => (db.prepare(`SELECT MIN(${column}) AS on_ FROM ${table}`).get() as { on_: string | null }).on_);
  for (const entity of ["daily", "purchases", "expenses", "sale_payments"] as const)
    dates.push(...feedList(db, entity).map((r) => String(r.on)));
  return dates.reduce<string>((a, on) => (on !== null && monthOf(on) < a ? monthOf(on) : a), current);
}

export function workbookScope(db: Db, query: Record<string, unknown>, now = new Date()): WorkbookScope {
  const range = scalar(query.range, "month");
  if (range !== "month" && range !== "all") return invalid("Choose this month or everything.");
  const today = farmToday(now),
    currentMonth = monthOf(today),
    first = firstMonth(db, currentMonth),
    lastFinished = monthOf(shift(currentMonth + "-01", -1)),
    month = scalar(query.month, lastFinished < first ? first : lastFinished);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) invalid("Choose a month, such as 2030-10.");
  if (month > currentMonth) invalid(`${monthName(month)} has not started yet.`);
  if (month < first) invalid(`There are no records before ${monthName(first)}.`);

  const all = range === "all",
    inProgress = month === currentMonth,
    from = (all ? first : month) + "-01",
    to = all ? today : lastDay(month),
    done = finishedThrough(to, today),
    years = first.slice(0, 4) === currentMonth.slice(0, 4),
    allLabel =
      first === currentMonth
        ? monthName(first)
        : `${years ? monthName(first).split(" ")[0] : monthName(first)} to ${monthName(currentMonth)}`;
  const name =
    all && first !== currentMonth ? `${first}-to-${currentMonth}` : month + (inProgress ? "-so-far" : "");
  return {
    month, range, allLabel, currentMonth, inProgress, from, to, today,
    label: all ? allLabel : monthName(month),
    firstMonth: first,
    filename: `dairy-360-${name}.xlsx`,
    until: to < today ? to : today,
    finished: done < from ? null : done,
    months: all ? monthsBetween(first, currentMonth) : [month],
  };
}

const vague = (precision: DatePrecision) => precision === "year" || precision === "estimated";

/** Is a record of this date in the file? "Everything" also holds what came before the first month. */
export function inScope(s: WorkbookScope, on: string, precision: DatePrecision): boolean {
  if (s.range === "all") return monthOf(on) <= s.currentMonth;
  return !vague(precision) && monthOf(on) === s.month;
}
/** Might it belong to this month, though nobody can say? Then the tab counts it instead of guessing. */
export function leftOut(s: WorkbookScope, on: string, precision: DatePrecision): boolean {
  return s.range === "month" && vague(precision) && on.slice(0, 4) === s.month.slice(0, 4);
}
/** An exact date as YYYY-MM-DD; anything less as words, so no day is shown that nobody knew. */
export function dateCell(on: string | null, precision: DatePrecision | null): string | null {
  if (!on) return null;
  if (precision === "day") return on;
  if (precision === "month") return `${dayName(on).split(" ")[1]} ${on.slice(0, 4)}`;
  return precision === "year" ? on.slice(0, 4) : `about ${on.slice(0, 4)}`;
}

/** Health's own date: when it happened, when it is due, or when a plan was written down. */
export function healthDate(r: HealthRecord): { on: string; precision: DatePrecision } {
  const on = r.occurred_on ?? r.due_on;
  if (on) return { on, precision: r.date_precision ?? "day" };
  return { on: farmToday(new Date(r.recorded_at)), precision: "day" };
}
/** Everything about an animal's health; the product list is a catalogue, not a record. */
export function healthRecords(db: Db): HealthRecord[] {
  // Every change stamps the record again; only its first revision knows the day it was entered.
  const entered = new Map(
    (db.prepare("SELECT record_id, recorded_at FROM registry_health_revisions WHERE revision = 1").all() as { record_id: string; recorded_at: string }[])
      .map((r) => [r.record_id, r.recorded_at]),
  );
  return healthList(db)
    .filter((r) => r.entity !== "products")
    .map((r) => ({ ...r, recorded_at: entered.get(r.id) ?? r.recorded_at }));
}

export function costData(db: Db): CostData {
  return {
    items: feedList(db, "items"),
    purchases: feedList(db, "purchases"),
    crops: feedList(db, "crops"),
    expenses: feedList(db, "expenses"),
    wages: allWagePeriods(db),
    engagements: allEngagements(db),
  };
}
export const dispatchesIn = (db: Db, from: string, to: string) =>
  db
    .prepare(
      `SELECT * FROM registry_dispatches WHERE occurred_on BETWEEN ? AND ?
        ORDER BY occurred_on, CASE session WHEN 'morning' THEN 0 ELSE 1 END, id`,
    )
    .all(from, to) as DispatchRow[];
export const milkingsIn = (db: Db, from: string, to: string) =>
  db
    .prepare(
      `SELECT * FROM registry_milkings WHERE occurred_on BETWEEN ? AND ?
        ORDER BY occurred_on, CASE session WHEN 'morning' THEN 0 ELSE 1 END, animal_id`,
    )
    .all(from, to) as RegistryMilkingRow[];

/** What was owed at the end of a month. Statements skip quiet months, so the balance is carried. */
export function closingAt(months: { month: string; closing_minor: number }[], month: string): number {
  return months.filter((m) => m.month <= month).at(-1)?.closing_minor ?? 0;
}

const SHOWN = 5;
/** Oldest first; when there are too many, the latest ones and how many came before. */
const dates = (list: string[], count = list.length) =>
  list.slice(-SHOWN).join(", ") + (count > SHOWN ? ` and ${count - SHOWN} earlier` : "");
const people = (list: string[]) =>
  list.slice(0, SHOWN).join(", ") + (list.length > SHOWN ? ` and ${list.length - SHOWN} more` : "");
export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function workbookCheck(db: Db, query: Record<string, unknown>, now = new Date()): WorkbookCheck {
  return db.transaction(() => {
    const s = workbookScope(db, query, now);
    const { month, range, label, allLabel, firstMonth: first, currentMonth, inProgress, filename } = s;
    return {
      month, range, label, allLabel, firstMonth: first, currentMonth, inProgress, filename,
      open: openItems(db, s),
      noRecord: noRecord(db, s),
    };
  })();
}

function openItems(db: Db, s: WorkbookScope): string[] {
  const open: string[] = [];
  const add = (n: number, one: string, many: string, rest = "") => {
    if (n) open.push(count(n, one, many) + rest);
  };

  if (s.finished) {
    // Never past the last finished day: today's evening is not late at noon.
    const r = reconcileRange(db, s.from, s.finished, s.finished),
      n = r.sessions - r.complete_sessions,
      order = (i: { occurred_on: string; session: string }) => i.occurred_on + (i.session === "morning" ? 0 : 1);
    const named = [...r.incomplete]
      .sort((a, b) => order(a).localeCompare(order(b)))
      .map((i) => `${dayName(i.occurred_on)} ${i.session}`);
    add(n, "milk session has a buyer with no answer", "milk sessions have a buyer with no answer", `: ${dates(named, n)}`);

    const began = (db.prepare("SELECT MIN(occurred_on) AS on_ FROM registry_milkings").get() as { on_: string | null }).on_;
    if (began !== null && began <= s.finished) {
      const m = milkingReport(milkingsIn(db, s.from, s.finished), allLactations(db), s.finished, began < s.from ? s.from : undefined);
      add(m.sessions - m.complete_sessions, "milking session has an animal with no answer", "milking sessions have an animal with no answer");
    }
  }

  const destinations = allDestinations(db),
    billable = new Set(destinations.filter((d) => d.billable).map((d) => d.id));
  add(
    dispatchesIn(db, s.from, s.until).filter((d) => billable.has(d.destination_id) && unpriced(d)).length,
    "milk sale has no price", "milk sales have no price",
  );
  // By month: over a longer stretch `costs` does not say whose wages are missing.
  const spent = costData(db),
    byMonth = s.months.map((month) => ({ month, totals: costs(spent, month + "-01", lastDay(month), s.today).totals }));
  add(byMonth.reduce((n, m) => n + m.totals.unpriced, 0), "feed purchase has no price", "feed purchases have no price");

  const fed = feedList(db, "daily").map((d) => String(d.on)).sort()[0];
  if (s.finished && fed && fed <= s.finished) {
    const days = feedHistory(db, fed > s.from ? fed : s.from, s.finished);
    const none = days.filter((d) => !d.summary).map((d) => dayName(d.on)),
      partial = days.filter((d) => d.summary?.completeness === "partial").map((d) => dayName(d.on));
    add(none.length, "feeding day has no record", "feeding days have no record", `: ${dates(none)}`);
    add(partial.length, "feeding day is marked partial", "feeding days are marked partial", `: ${dates(partial)}`);
  }

  for (const { month, totals } of byMonth)
    add(totals.wagesMissing, "person has no wage entered", "people have no wage entered", ` for ${monthName(month)}`);

  // Balances are judged once a month is over: during it, nobody is late yet.
  const ended = s.range === "month" ? s.month : monthOf(shift(s.currentMonth + "-01", -1));
  if (ended < s.currentMonth && ended >= s.firstMonth) {
    type Money = { month: string; closing_minor: number; payments: { method: PaymentMethod }[] };
    const owing = (months: Money[]) =>
      closingAt(months, ended) > 0 &&
      !months.some((m) => m.month > ended && m.payments.some((p) => p.method !== "adjustment"));
    const since = `, with no payment since ${monthName(ended)} ended: `;
    const buyers = destinations.filter((d) => d.billable && owing(statement(db, d.id)!.months)).map((d) => d.name);
    add(buyers.length, "buyer still owes", "buyers still owe", since + people(buyers));
    const staff = allPeople(db).filter((p) => owing(wageStatement(db, p.id)!.months)).map((p) => p.name ?? p.identifier).sort();
    add(staff.length, "person is owed wages", "people are owed wages", since + people(staff));
  }
  return open;
}

function noRecord(db: Db, s: WorkbookScope): string[] {
  const feed = (entity: "daily" | "purchases" | "expenses") =>
    feedList(db, entity).some((r) => String(r.on) >= s.from && String(r.on) <= s.to);
  const has: [string, boolean][] = [
    ["milk", dispatchesIn(db, s.from, s.until).length > 0],
    ["milking", milkingsIn(db, s.from, s.until).length > 0],
    ["feeding days", feed("daily")],
    ["feed purchases", feed("purchases")],
    ["crop costs", feed("expenses")],
    ["health", healthRecords(db).some((r) => { const d = healthDate(r); return inScope(s, d.on, d.precision); })],
  ];
  return has.filter(([, any]) => !any).map(([name]) => name);
}
