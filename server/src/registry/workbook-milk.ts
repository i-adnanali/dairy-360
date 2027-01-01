// The month workbook's milk and money tabs, as plain tables.
//
// Every total is one the screens already show: milk from `calculate`, costs from
// `costs`, balances from the statements. This file only lays them out. Money is
// paisa here; workbook-file.ts turns it into rupees.
import type { AnalyticsBucket, CostTotals, DayNote, WorkbookCheck } from "@dairy/shared";
import { bounds, calculate, shift } from "./analytics";
import { costs } from "./analytics-costs";
import { dayNotes, milkOut, months as monthRows, unpriced } from "./analytics-milk-out";
import { allDestinations } from "./destinations";
import { dispatchAmountMinor } from "./dispatch";
import { closingAt, statement } from "./ledger";
import type { Db } from "./schema";
import { allPayments, allPeople, allWagePayments } from "./store";
import { farmStamp, farmToday } from "./time";
import type { DestinationKind, DestinationRow, DispatchRow, SourceForm } from "./types";
import { costData, count, dayName, dispatchesIn, type WorkbookScope } from "./workbook-scope";
import { wageStatement } from "./wages";

export type ColumnKind = "text" | "date" | "month" | "litres" | "money" | "number";
export type CellValue = string | number | null;
/** A plain value takes its column's kind. Summary's cells carry their own. */
export type Cell = CellValue | { value: CellValue; kind: ColumnKind };
export interface SheetTable {
  name: string;
  /** Lines above the headings. */
  notes: string[];
  columns: { heading: string; kind: ColumnKind; width: number }[];
  rows: Cell[][];
}

export const column = (heading: string, kind: ColumnKind = "text", width = 14) => ({ heading, kind, width });
export const SOURCES: Record<SourceForm, string> = {
  daily_herd_sheet: "Daily herd sheet", cycle_card: "Cycle card", direct_entry: "Direct entry", import: "Import", recall: "Recall",
};
const KINDS: Record<DestinationKind, string> = { dodhi: "Dodhi", household: "Household", shop: "Shop", home: "Home", staff: "Staff", other: "Other" };
const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const total = (ns: (number | null)[]) => {
  const known = ns.filter((n) => n !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};
const rupees = (minor: number) =>
  `${minor < 0 ? "-" : ""}Rs ${(Math.abs(minor) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const noPrice = (n: number) => count(n, "milk sale has no price", "milk sales have no price");
const some = (parts: (string | false | null)[]) => parts.filter(Boolean).join("; ") || null;
const ADVANCE = "A minus means paid in advance.";

interface Balance { month: string; name: string; opening: number; closing: number }

export function milkSheets(db: Db, scope: WorkbookScope, check: WorkbookCheck, now: Date): SheetTable[] {
  const destinations = allDestinations(db),
    by = new Map(destinations.map((d) => [d.id, d])),
    all = dispatchesIn(db, scope.firstMonth + "-01", scope.until),
    rows = all.filter((d) => d.occurred_on >= scope.from);
  // From the first month, not the last twelve: Months shows every one of them.
  const { buckets } = calculate(
    { animals: [], milk: [], lactations: [], dispatch: all, destinations },
    scope.firstMonth + "-01", scope.until, "all", scope.today,
  );
  const spent = costData(db);
  const costsOf = (month: string) => {
    const m = bounds("month", month + "-01");
    return costs(spent, m.from, m.to, scope.today).totals;
  };
  const buyers = buyerRows(db, scope, destinations, all);
  return [
    summary(scope, check, now, { buckets, rows, buyers, by, costs: scope.months.map(costsOf), payments: paymentsIn(db, scope) }),
    months(buckets, scope, costsOf),
    milkByDay(buckets, scope, rows, by),
    entries(rows, by),
    buyers.table,
    wages(db, scope, check),
    payments(db, scope),
  ];
}

const inRange = (scope: WorkbookScope) => (p: { occurred_on: string }) => p.occurred_on >= scope.from && p.occurred_on <= scope.to;
const paymentsIn = (db: Db, scope: WorkbookScope) => allPayments(db).filter(inRange(scope));
const within = (buckets: AnalyticsBucket[], scope: WorkbookScope) => buckets.filter((b) => b.on >= scope.from);

function summary(
  scope: WorkbookScope,
  check: WorkbookCheck,
  now: Date,
  data: {
    buckets: AnalyticsBucket[];
    rows: DispatchRow[];
    buyers: ReturnType<typeof buyerRows>;
    by: Map<string, DestinationRow>;
    costs: CostTotals[];
    payments: ReturnType<typeof paymentsIn>;
  },
): SheetTable {
  const m = milkOut(within(data.buckets, scope)),
    unpricedRows = data.rows.filter((d) => data.by.get(d.destination_id)?.billable && unpriced(d)).length,
    estimates = data.rows.filter(isEstimate).length,
    [first, last] = [scope.months[0], scope.months[scope.months.length - 1]];
  const at = (month: string, key: "opening" | "closing") => data.buyers.balances.filter((b) => b.month === month).map((b) => b[key]);
  const start = at(first, "opening"), end = at(last, "closing");
  // Kept apart: one buyer's advance does not pay another's milk.
  const owed = (ns: number[]) => ns.reduce((n, b) => n + Math.max(b, 0), 0);
  const ahead = (ns: number[]) => ns.reduce((n, b) => n + Math.max(-b, 0), 0);
  const adjusted = data.payments.filter((p) => p.method === "adjustment").reduce((n, p) => n + p.amount_minor, 0);
  const cost = (k: "feedMinor" | "wagesMinor" | "cropsMinor" | "totalMinor") => total(data.costs.map((c) => c[k]));
  const noFeedPrice = data.costs.reduce((n, c) => n + c.unpriced, 0),
    noWage = data.costs.reduce((n, c) => n + c.wagesMissing, 0);
  const feedNote = noFeedPrice > 0 && count(noFeedPrice, "purchase has no price", "purchases have no price"),
    wageNote = noWage > 0 && count(noWage, "wage not entered", "wages not entered");

  const line = (item: string, kind: ColumnKind, value: CellValue, note: string | null = null): Cell[] => [item, { value, kind }, note];
  const ongoing = scope.to >= scope.today;
  const stamp = farmStamp(now);
  const rows: Cell[][] = [
    line("Month", "text", scope.label + (scope.range === "month" && ongoing ? ", so far" : ""), ongoing ? `Up to ${fullDay(scope.today)}` : null),
    line("Made on", "text", `${fullDay(stamp.slice(0, 10))}, ${stamp.slice(11, 13)}:${stamp.slice(13, 15)}`,
      "A later download can differ: corrections to milk and wages replace the earlier entry."),
    line("Milk out", "litres", m.dispatched, m.missing > 0 ? count(m.missing, "answer missing", "answers missing") : null),
    line("Sold", "litres", m.sold),
    line("Not sold", "litres", m.nonSale),
    line("Litres a day", "litres", m.litresPerDay === null ? null : round(m.litresPerDay), m.days ? `Over ${count(m.days, "day", "days")} with milk recorded` : null),
    line("Sales", "money", m.salesMinor, unpricedRows ? `Left empty: ${noPrice(unpricedRows)}` : null),
    line("Average price a litre", "money", m.averagePriceMinor),
    line("Owed by buyers at start", "money", owed(start), ahead(start) ? `Not counting ${rupees(ahead(start))} paid in advance` : null),
    line("Received from buyers", "money", data.payments.reduce((n, p) => n + p.amount_minor, 0),
      data.payments.some((p) => p.method === "adjustment") ? `Includes adjustments of ${rupees(adjusted)}` : null),
    line("Owed by buyers at end", "money", owed(end)),
  ];
  if (ahead(end)) rows.push(line("Buyers in credit at end", "money", ahead(end), "Paid in advance, so not taken off what others owe"));
  rows.push(
    line("Feed bought", "money", cost("feedMinor"), some([feedNote])),
    line("Wages earned", "money", cost("wagesMinor"), some([wageNote])),
    line("Crop costs", "money", cost("cropsMinor")),
    line("Total costs", "money", cost("totalMinor"), some([feedNote, wageNote, "Health costs are on the Health tab only"])),
    line("Estimated entries", "number", estimates, data.rows.length ? `Of ${count(data.rows.length, "milk entry", "milk entries")}` : null),
    ...(check.open.length ? check.open : ["Nothing is missing that the app can see."]).map((o) => line("Still open", "text", o)),
    ...check.noRecord.map((n) => line("No record of", "text", n)),
    ...[...dayNotes(data.rows, [...data.by.values()]).map((n) => ({ on: n.on, text: unusual(n) })), ...entryNotes(data.rows, data.by)]
      .sort((a, b) => a.on.localeCompare(b.on))
      .map((n) => line("Unusual day", "date", n.on, n.text)),
  );
  return { name: "Summary", notes: [], columns: [column("Item", "text", 26), column("Figure", "text", 30), column("Note", "text", 70)], rows };
}
const fullDay = (on: string) => `${dayName(on)} ${on.slice(0, 4)}`;
const unusual = (n: DayNote) =>
  n.litres === null
    ? `${n.names.join(", ")} took none${n.text ? `: ${n.text}` : ""}`
    : `${n.names.join(", ")} took ${n.litres} L${n.text ? `: ${n.text}` : ""}`;

/**
 * Notes `dayNotes` leaves out, such as a regular buyer's share still to be
 * added. A note repeated from day to day only says where the figure came from,
 * so only one that belongs to a single day is unusual.
 */
function entryNotes(rows: DispatchRow[], by: Map<string, DestinationRow>): { on: string; text: string }[] {
  const days = new Map<string, Set<string>>();
  for (const d of rows) if (d.note) days.set(d.note, (days.get(d.note) ?? new Set()).add(d.occurred_on));
  const found = new Map<string, { on: string; text: string }>();
  for (const d of rows) {
    const taker = by.get(d.destination_id);
    if (!d.note || !taker || days.get(d.note)!.size > 1 || (d.status === "taken" && !taker.standing)) continue;
    found.set(d.destination_id + d.note, { on: d.occurred_on, text: `${taker.name}: ${d.note}` });
  }
  return [...found.values()];
}

function months(buckets: AnalyticsBucket[], scope: WorkbookScope, costsOf: (month: string) => CostTotals): SheetTable {
  return {
    name: "Months",
    notes: [],
    columns: [
      column("Month", "month", 12), column("Milk out", "litres"), column("Sold", "litres"), column("Not sold", "litres"),
      column("Litres a day", "litres"), column("Sales", "money"), column("Average price", "money"), column("Feed", "money"),
      column("Wages", "money"), column("Crop costs", "money"), column("Milk answers missing", "number", 22), column("Note", "text", 60),
    ],
    rows: monthRows(buckets, scope.today, costsOf).map((m) => [
      m.month, m.dispatched, m.sold, m.nonSale, m.litresPerDay === null ? null : round(m.litresPerDay), m.salesMinor, m.averagePriceMinor,
      m.costs.feedMinor, m.costs.wagesMinor, m.costs.cropsMinor, m.missing,
      some([
        m.inProgress && "so far",
        m.unpricedLitres > 0 && `${m.unpricedLitres} L sold with no price`,
        m.costs.unpriced > 0 && count(m.costs.unpriced, "feed purchase has no price", "feed purchases have no price"),
        m.costs.wagesMissing > 0 && count(m.costs.wagesMissing, "wage not entered", "wages not entered"),
      ]),
    ]),
  };
}

function milkByDay(buckets: AnalyticsBucket[], scope: WorkbookScope, rows: DispatchRow[], by: Map<string, DestinationRow>): SheetTable {
  // By id: two buyers may share a name.
  const takers = [...new Set(rows.map((d) => d.destination_id))]
    .map((id) => by.get(id)!)
    .sort((a, b) => Number(b.billable) - Number(a.billable) || Number(b.standing) - Number(a.standing) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const litres = new Map<string, number>();
  for (const d of rows) {
    const k = `${d.occurred_on}/${d.destination_id}`;
    litres.set(k, round((litres.get(k) ?? 0) + (d.litres ?? 0)));
  }
  const byDay = new Map<string, AnalyticsBucket[]>();
  for (const b of within(buckets, scope)) byDay.set(b.on, [...(byDay.get(b.on) ?? []), b]);
  const table = [...byDay].map(([on, bs]) => {
    const m = milkOut(bs);
    return [on, ...takers.map((t) => litres.get(`${on}/${t.id}`) ?? null), m.dispatched, m.sold, m.salesMinor, m.missing];
  });
  return {
    name: "Milk by day",
    notes: ["Litres. 0 means they took none. An empty cell means nothing was entered."],
    columns: [
      column("Date", "date"), ...takers.map((t) => column(t.name, "litres", Math.max(12, Math.min(t.name.length + 2, 24)))),
      column("Total", "litres"), column("Sold", "litres"), column("Sales", "money"), column("Answers missing", "number", 17),
    ],
    rows: rows.length || table.some((r) => r[r.length - 1]) ? table : [],
  };
}

const isEstimate = (d: DispatchRow) => /estimate/i.test(d.note ?? "");
function entries(rows: DispatchRow[], by: Map<string, DestinationRow>): SheetTable {
  return {
    name: "Milk entries",
    notes: ["Price is the one agreed for each lot, such as Rs 7,000 per 40 litres. Estimate says yes when the note has the word \"estimate\"."],
    columns: [
      column("Date", "date"), column("Session", "text", 10), column("Taker", "text", 20), column("Kind", "text", 11), column("Answer", "text", 9),
      column("Litres", "litres", 10), column("Price", "money", 12), column("Per litres", "number", 11), column("Amount", "money", 13),
      column("Reason", "text", 24), column("Estimate", "text", 10), column("Note", "text", 40), column("Handed over by", "text", 16),
      column("Source", "text", 17), column("Entered on", "date"),
    ],
    rows: rows.map((d) => {
      const t = by.get(d.destination_id)!, taken = d.status === "taken";
      return [
        d.occurred_on, d.session, t.name, KINDS[t.kind], d.status, taken ? d.litres : 0, d.price_minor, d.price_unit_litres,
        taken && t.billable && !unpriced(d) ? dispatchAmountMinor(d) : null,
        d.reason, isEstimate(d) ? "yes" : null, d.note, d.observed_by, SOURCES[d.source_form], farmToday(new Date(d.recorded_at)),
      ];
    }),
  };
}

function buyerRows(db: Db, scope: WorkbookScope, destinations: DestinationRow[], all: DispatchRow[]) {
  const balances: Balance[] = [], rows: Cell[][] = [];
  const statements = destinations.map((d) => ({ d, months: statement(db, d.id)!.months }));
  const free: Cell = { value: "not billed", kind: "text" };
  for (const month of scope.months)
    for (const { d, months } of statements) {
      const m = months.find((x) => x.month === month);
      if (!d.billable) {
        if (m) rows.push([month, d.name, KINDS[d.kind], m.litres, free, null, null, free]);
        continue;
      }
      const { opening, closing } = around(months, month);
      if (!m && !opening && !closing) continue;
      balances.push({ month, name: d.name, opening, closing });
      rows.push([month, d.name, KINDS[d.kind], m?.dispatches.length ? m.litres : null, opening, m?.billed_minor ?? 0, m?.paid_minor ?? 0, closing]);
    }
  const billable = new Set(destinations.filter((d) => d.billable).map((d) => d.id)),
    none = all.filter((d) => billable.has(d.destination_id) && unpriced(d)).length;
  const table: SheetTable = {
    name: "Buyers",
    notes: [
      `Money is for milk only. Received includes adjustments. ${ADVANCE}`,
      ...(none ? [`${noPrice(none)} and ${none === 1 ? "counts" : "count"} as Rs 0 here.`] : []),
    ],
    columns: [
      column("Month", "month", 12), column("Name", "text", 22), column("Kind", "text", 12), column("Litres", "litres"),
      column("Owed at start", "money", 16), column("Sold", "money"), column("Received", "money"), column("Owed at end", "money", 16),
    ],
    rows,
  };
  return { table, balances };
}
/** The balance before a month and after it, carried across months with nothing in them. */
function around(months: { month: string; closing_minor: number }[], month: string) {
  return { opening: closingAt(months, shift(month + "-01", -1).slice(0, 7)), closing: closingAt(months, month) };
}

function wages(db: Db, scope: WorkbookScope, check: WorkbookCheck): SheetTable {
  const staff = allPeople(db)
    .map((p) => ({ name: p.name ?? p.identifier, months: wageStatement(db, p.id)!.months }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const rows: Cell[][] = [];
  for (const month of scope.months)
    for (const { name, months } of staff) {
      const m = months.find((x) => x.month === month), { opening, closing } = around(months, month);
      if (m || opening || closing) rows.push([month, name, opening, m?.earned_minor ?? 0, m?.paid_minor ?? 0, closing]);
    }
  return {
    name: "Wages",
    notes: [
      `A wage counts in the month it starts. Paid includes adjustments. ${ADVANCE}`,
      ...check.open.filter((o) => o.includes("no wage entered")).map((o) => o + "."),
    ],
    columns: [
      column("Month", "month", 12), column("Name", "text", 22), column("Owed at start", "money", 16), column("Earned", "money"),
      column("Paid", "money"), column("Owed at end", "money", 16),
    ],
    rows,
  };
}

function payments(db: Db, scope: WorkbookScope): SheetTable {
  const names = new Map([...allDestinations(db).map((d) => [d.id, d.name] as const), ...allPeople(db).map((p) => [p.id, p.name ?? p.identifier] as const)]);
  const rows = [
    ...paymentsIn(db, scope).map((p) => ({ ...p, who: p.destination_id, direction: "Received from", what: "milk" })),
    ...allWagePayments(db).filter(inRange(scope)).map((p) => ({ ...p, who: p.person_id, direction: "Paid to", what: "wages" })),
  ].sort((a, b) => a.occurred_on.localeCompare(b.occurred_on) || a.recorded_at.localeCompare(b.recorded_at) || a.id.localeCompare(b.id));
  return {
    name: "Payments",
    notes: ["An adjustment changes a balance without money changing hands. Fodder money is on the Feed and crops tab."],
    columns: [
      column("Date", "date"), column("Direction", "text", 15), column("Name", "text", 22), column("For", "text", 9), column("Method", "text", 12),
      column("Amount", "money"), column("Reference", "text", 18), column("Note", "text", 50),
    ],
    rows: rows.map((p) => [p.occurred_on, p.direction, names.get(p.who) ?? null, p.what, p.method, p.amount_minor, p.reference, p.note]),
  };
}
