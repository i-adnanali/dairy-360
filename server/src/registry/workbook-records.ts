// The month workbook's record tabs: feed, herd, milking and health. And the
// whole workbook, read in one transaction so no tab is a moment behind another.
import type { AnimalStatusRow, RegistryEvent, RegistrySex } from "./types";
import { deliveryDays, feedList, type FeedData, type FeedRecord } from "./feed";
import { saleDue } from "./feed-sales";
import type { HealthRecord } from "./health";
import { effectiveEvents } from "./project";
import { herd } from "./reads";
import type { Db } from "./schema";
import { allAnimals, allEvents } from "./store";
import { SOURCES, column, milkSheets, type Cell, type SheetTable } from "./workbook-milk";
import {
  count, dateCell, dayName, healthDate, healthRecords, inScope, leftOut, milkingsIn, workbookCheck, workbookScope, type WorkbookScope,
} from "./workbook-scope";

export function monthWorkbook(
  db: Db,
  query: Record<string, unknown>,
  now = new Date(),
): { scope: WorkbookScope; sheets: SheetTable[] } {
  return db.transaction(() => {
    const scope = workbookScope(db, query, now);
    return { scope, sheets: [...milkSheets(db, scope, workbookCheck(db, query, now), now), ...recordSheets(db, scope)] };
  })();
}

export function recordSheets(db: Db, scope: WorkbookScope): SheetTable[] {
  const names = new Map(allAnimals(db).map((a) => [a.id, a.name ? `${a.id} ${a.name}` : a.id]));
  const animal = (id: string | null | undefined) => (id ? names.get(id) ?? id : null);
  return [
    feedAndCrops(db, scope), feedingDays(db, scope, animal), herdNow(db, scope), herdEvents(db, scope, animal), milking(db, scope, animal), health(db, scope, animal),
  ];
}

const words = (v: unknown) => String(v).replaceAll("_", " ");
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
const number = (v: unknown) => (typeof v === "number" ? v : null);
const joined = (parts: unknown[], by = ", ") => parts.filter(Boolean).join(by) || null;
/** Said above the table, so a record nobody can place is missing in plain sight. */
const omitted = (n: number, one: string, many: string, why: [string, string]) =>
  n ? [`${count(n, one, many)} ${n === 1 ? why[0] : why[1]} ${n === 1 ? "is" : "are"} left out. Everything includes ${n === 1 ? "it" : "them"}.`] : [];
const byYear: [string, string] = ["known only by its year", "known only by their year"];
/** Oldest first; a record with no date comes last. */
const inOrder = (rows: { on: string | null; cells: Cell[] }[]) =>
  rows
    .map((r, i) => ({ ...r, i }))
    .sort((a, b) => (a.on ?? "9999").localeCompare(b.on ?? "9999") || a.i - b.i)
    .map((r) => r.cells);

function feedAndCrops(db: Db, scope: WorkbookScope): SheetTable {
  const label = (entity: "items" | "crops") => {
    const by = new Map(feedList(db, entity).map((r) => [r.id, String(r.label)]));
    return (id: unknown) => by.get(String(id)) ?? null;
  };
  const item = label("items"), crop = label("crops"), rows: { on: string | null; cells: Cell[] }[] = [];
  // The same rule as `costs`: a month-only purchase counts where its whole month is in range.
  for (const p of feedList(db, "purchases")) {
    const [first, last] = deliveryDays(p, scope.today);
    if (first < scope.from || last > scope.to) continue;
    rows.push({
      on: String(p.on),
      cells: [
        dateCell(String(p.on), p.on_precision === "month" ? "month" : "day"), "Feed purchase", item(p.item_id), text(p.supplier),
        number(p.quantity), text(p.unit), number(p.total_minor), null, null, text(p.notes),
      ],
    });
  }
  const within = (r: FeedRecord) => String(r.on) >= scope.from && String(r.on) <= scope.to;
  for (const e of feedList(db, "expenses").filter(within))
    rows.push({ on: String(e.on), cells: [String(e.on), `Crop cost: ${words(e.category)}`, crop(e.crop_id), null, null, null, number(e.amount_minor), null, null, text(e.notes)] });

  const sales = feedList(db, "sales"), bySale = new Map(sales.map((s) => [s.id, s]));
  let undated = 0;
  for (const s of sales) {
    const on = text(s.agreed_on), precision = (s.agreed_precision ?? "day") as Parameters<typeof dateCell>[1] & string;
    if (on ? !inScope(scope, on, precision) : scope.range === "month") {
      if (!on || leftOut(scope, on, precision)) undated++;
      continue;
    }
    const kanals = Number(s.kanals), rate = number(s.rate_minor);
    rows.push({ on, cells: [dateCell(on, precision), "Fodder sale", crop(s.crop_id), text(s.buyer), kanals, "kanals", null, rate === null ? null : saleDue(kanals, rate), null, text(s.notes)] });
  }
  for (const p of feedList(db, "sale_payments").filter(within)) {
    const s = bySale.get(String(p.sale_id));
    rows.push({ on: String(p.on), cells: [String(p.on), "Fodder payment", crop(s?.crop_id), text(s?.buyer), null, null, null, null, number(p.amount_minor), text(p.notes)] });
  }
  return {
    name: "Feed and crops",
    notes: [
      "Feed counts on the day it was bought. An empty cost was not entered. Fodder money is never part of the milk figures.",
      ...omitted(undated, "fodder sale", "fodder sales", ["with no exact month", "with no exact month"]),
    ],
    columns: [
      column("Date", "date"), column("Kind", "text", 24), column("Item or crop", "text", 22), column("Supplier or buyer", "text", 22), column("Quantity", "number", 11),
      column("Unit", "text", 10), column("Cost", "money"), column("Fodder sold for", "money", 17), column("Fodder money received", "money", 22), column("Note", "text", 50),
    ],
    rows: inOrder(rows),
  };
}

type AnimalLabel = (id: string | null | undefined) => string | null;
function feedingDays(db: Db, scope: WorkbookScope, animal: AnimalLabel): SheetTable {
  const items = new Map(feedList(db, "items").map((i) => [i.id, String(i.label)])),
    crops = new Map(feedList(db, "crops").map((c) => [c.id, String(c.label)]));
  const source = (s: FeedData) =>
    s.kind === "crop" ? crops.get(String(s.ref_id)) : s.kind === "purchase" || s.kind === "purchased" ? "bought" : String(s.kind);
  const given = (l: FeedData) =>
    l.recipients === "milking" ? "milking animals"
    : l.recipients === "herd" ? "whole herd"
    : l.recipients === "selected" ? joined((l.animal_ids as string[]).map(animal))
    : "not stated";
  const rows: { on: string; cells: Cell[] }[] = [];
  for (const d of feedList(db, "daily")) {
    const on = String(d.on);
    if (on < scope.from || on > scope.to) continue;
    const day = [d.assessment === "not_applicable" ? "no fresh fodder given" : words(d.assessment), String(d.completeness)];
    const lines = d.lines as FeedData[];
    if (!lines.length) rows.push({ on, cells: [on, null, null, null, null, null, ...day, text(d.notes)] });
    lines.forEach((l, i) =>
      rows.push({
        on,
        cells: [
          on, items.get(String(l.item_id)) ?? null, number(l.quantity), text(l.unit), given(l),
          joined([...new Set((l.sources as FeedData[]).map(source))]), ...day,
          joined([l.purpose, l.preparation !== "unknown" && words(l.preparation), l.notes, i === 0 && d.notes], "; "),
        ],
      }),
    );
  }
  return {
    name: "Feeding days",
    notes: ["An empty quantity means it was given but not measured. Supply is about fresh fodder. A day marked partial has something still unknown."],
    columns: [
      column("Date", "date"), column("Item", "text", 22), column("Quantity", "number", 11), column("Unit", "text", 10), column("Given to", "text", 24),
      column("Source", "text", 24), column("Supply", "text", 22), column("Record", "text", 11), column("Note", "text", 50),
    ],
    rows: inOrder(rows),
  };
}

/** The farm's own words, as on the Herd screen (web `life-stage.ts`). */
function stage(status: AnimalStatusRow["status"] | null, sex: RegistrySex): string | null {
  if (status === "calf") return sex === "male" ? "katta" : "katti";
  if (status === "male") return "sandda";
  if (sex === "male") return status;
  if (status === "heifer") return "choti";
  if (status === "lactating") return "majj · in milk";
  return status === "dry" ? "majj · dry" : status;
}
function herdNow(db: Db, scope: WorkbookScope): SheetTable {
  return {
    name: "Herd",
    notes: [`As the herd stands on ${dayName(scope.today)} ${scope.today.slice(0, 4)}, not at the end of the month.`],
    columns: [column("Number", "text", 12), column("Name", "text", 18), column("Tag", "text", 12), column("Status", "text", 18), column("Born", "date"), column("Calvings", "number", 11)],
    rows: herd(db).map((a) => [a.id, a.name, a.tag_no, stage(a.status, a.sex), dateCell(a.birth_on, a.birth_precision), a.parity]),
  };
}

const SERVICES: Record<string, string> = { ai: "AI", natural_observed: "bull, seen", bull_exposure: "bull running with her" };
const METHODS: Record<string, string> = { palpation: "by hand", ultrasound: "ultrasound", pag: "PAG blood test", progesterone: "progesterone" };
/** Title and details, in the words of the animal's Timeline (web `event-list`, `breeding-words.ts`). */
function told(e: RegistryEvent, animal: AnimalLabel): [title: string, details: string | null] {
  const p = e.payload, s = (k: string) => text(p[k]);
  switch (e.type) {
    case "birth": return ["Born", joined([p.dam_id === null ? "mother not known" : `mother ${animal(s("dam_id"))}`, s("sex"), words(p.outcome)])];
    case "acquired": return ["Acquired", s("from") && `from ${s("from")}`];
    case "calving": return ["Calved", joined([`calf ${s("calf_id")}`, s("calf_sex"), words(p.outcome), s("assistance") && `help: ${words(p.assistance)}`])];
    case "dry_off": return ["Dried off", s("reason") && words(p.reason)];
    case "departure": return ["Left the farm", joined([words(p.reason), s("to") && `to ${s("to")}`, s("cause")])];
    case "note": return ["Note", s("text")];
    case "heat_observed": return ["Heat seen", s("sign")];
    case "insemination":
      return ["Service", joined([SERVICES[String(p.service_type)], typeof p.exposure_days === "number" && `${p.exposure_days} days`])];
    case "pregnancy_check":
      return ["Pregnancy check", joined([METHODS[String(p.method)], p.result === "positive" ? "pregnant" : "not pregnant"])];
    case "abortion": return ["Loss seen", null];
    case "null_observation": return ["Watched, none seen", p.watched_for === "heat" ? "for heat" : "for a pregnancy check"];
  }
}
function herdEvents(db: Db, scope: WorkbookScope, animal: AnimalLabel): SheetTable {
  const events = effectiveEvents(allEvents(db));
  const rows = events
    .filter((e) => inScope(scope, e.occurred_on, e.date_precision))
    .map((e) => {
      const [title, details] = told(e, animal);
      return { on: e.occurred_on, cells: [dateCell(e.occurred_on, e.date_precision), animal(e.animal_id), title, details, text(e.payload.notes), SOURCES[e.source_form]] };
    });
  return {
    name: "Herd events",
    notes: [
      "A corrected event shows only its current version.",
      ...omitted(events.filter((e) => leftOut(scope, e.occurred_on, e.date_precision)).length, "herd event", "herd events", byYear),
    ],
    columns: [column("Date", "date"), column("Animal", "text", 22), column("Event", "text", 18), column("Details", "text", 44), column("Note", "text", 44), column("Source", "text", 17)],
    rows: inOrder(rows),
  };
}

const ANSWERS = { measured: "measured", milked_not_measured: "milked, not measured", not_milked: "not milked" };
function milking(db: Db, scope: WorkbookScope, animal: AnimalLabel): SheetTable {
  return {
    name: "Milking",
    notes: ["Litres is empty when she was milked but not measured, and when she was not milked."],
    columns: [
      column("Date", "date"), column("Session", "text", 10), column("Animal", "text", 22), column("Answer", "text", 21), column("Litres", "litres", 10),
      column("Reason", "text", 28), column("Note", "text", 40),
    ],
    rows: milkingsIn(db, scope.from, scope.until).map((m) => [m.occurred_on, m.session, animal(m.animal_id), ANSWERS[m.status], m.yield_litres, m.reason, m.note]),
  };
}

function health(db: Db, scope: WorkbookScope, animal: AnimalLabel): SheetTable {
  const all = healthRecords(db), by = new Map(all.map((r) => [r.id, r]));
  const rows = all.flatMap((r) => {
    const { on, precision } = healthDate(r);
    if (!inScope(scope, on, precision)) return [];
    const [kind, details] = healthWords(r, by);
    // Rupees only: another currency in this column would be added up as if it were rupees.
    const cost = r.entity === "costs" && r.currency === "PKR" ? number(r.amount_minor) : null;
    const who = r.vet ?? r.administrator ?? r.prescriber;
    return [{ on, cells: [dateCell(on, precision), animal(r.animal_id), kind, details, r.status ? words(r.status) : null, cost, joined([who && `by ${who}`, r.outcome, r.reason !== details && r.reason], "; ")] as Cell[] }];
  });
  const vague = all.filter((r) => { const d = healthDate(r); return leftOut(scope, d.on, d.precision); }).length;
  return {
    name: "Health",
    notes: [
      "Health costs are not part of the costs on Summary or Months. A task is dated by the day it is due. A plan is dated by the day it was entered.",
      ...omitted(vague, "health record", "health records", byYear),
    ],
    columns: [
      column("Date", "date"), column("Animal", "text", 22), column("Kind", "text", 14), column("Details", "text", 50), column("Status", "text", 12),
      column("Cost", "money"), column("Note", "text", 44),
    ],
    rows: inOrder(rows),
  };
}
function healthWords(r: HealthRecord, by: Map<string, HealthRecord>): [kind: string, details: string | null] {
  switch (r.entity) {
    case "visits": return ["Vet visit", text(r.reason)];
    case "examinations": return ["Examination", joined([r.findings, r.diagnosis && `${r.certainty}: ${r.diagnosis}`], "; ")];
    case "cases": return ["Case", text(r.title)];
    case "plans": return ["Plan", text(r.instructions)];
    case "tasks": return ["Task", text(r.instructions)];
    case "results": return [r.kind === "test" ? "Test result" : "Follow-up", text(r.result)];
    case "administrations":
      return [
        r.kind === "vaccine" ? "Vaccine" : r.kind === "medicine" ? "Medicine" : "Given",
        joined([r.product_name, r.amount != null ? `${r.amount} ${r.unit ?? ""}`.trim() : r.details_unknown && "details not known"]),
      ];
    case "costs": {
      const on = by.get(r.administration_id ?? r.visit_id);
      const foreign = r.currency !== "PKR" && r.amount_minor != null && `${r.currency} ${(r.amount_minor / 100).toFixed(2)}`;
      return ["Cost", joined([foreign, r.amount_minor == null && "amount not known", on && healthWords(on, by)[1]])];
    }
    default: return [words(r.entity), null];
  }
}
