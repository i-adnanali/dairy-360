// Invented records for the month workbook's tests. Never imports a database.
import { addDestination, setPrice } from "./destinations";
import { saveDispatchSession } from "./dispatch";
import { feedSave } from "./feed";
import { freshDb } from "./fixtures";
import { recordPayment } from "./ledger";
import type { Db } from "./schema";
import type { DestinationKind, MilkingSession } from "./types";
import type { Cell, CellValue, SheetTable } from "./workbook-milk";

/** Farm time is UTC+5, so this is 15:00 on 3 November 2026. */
export const NOW = new Date("2026-11-03T10:00:00Z");
export const BY = { source_form: "direct_entry" as const, recorded_by: "test" };
const SESSIONS = ["morning", "evening"] as const;

/** `span("2026-10", 1, 3)`: the first three days of October. */
export const span = (month: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${month}-${String(from + i).padStart(2, "0")}`);

export function taker(db: Db, name: string, kind: DestinationKind, standing = true, startedOn = "2026-09-01") {
  const billable = kind === "dodhi" || kind === "household" || kind === "shop";
  const id = addDestination(db, { name, kind, standing, billable, started_on: startedOn, recorded_by: "test" }).id;
  if (billable)
    setPrice(db, { destination_id: id, effective_from: startedOn, price_minor: 700_000, price_unit_litres: 40, recorded_by: "test" });
  return id;
}

/** One session. Litres; `null` for "took none"; a string adds a note to the litres. */
export function milk(
  db: Db,
  on: string,
  session: MilkingSession,
  entries: Record<string, number | null | { litres: number; note: string } | { reason: string; note?: string }>,
) {
  saveDispatchSession(db, {
    occurred_on: on, session, provenance: BY,
    entries: Object.entries(entries).map(([destination_id, v]) => {
      if (v === null) return { destination_id, status: "none" as const, reason: "did not come" };
      if (typeof v === "number") return { destination_id, status: "taken" as const, litres: v };
      if ("reason" in v) return { destination_id, status: "none" as const, reason: v.reason, note: v.note };
      return { destination_id, status: "taken" as const, litres: v.litres, note: v.note };
    }),
  });
}

/** Buyer A at Rs 7,000 per 40 L, and the house. September and October complete; September paid on 1 October. */
export function farm() {
  const db = freshDb();
  const a = taker(db, "Buyer A", "dodhi"), house = taker(db, "House", "home");
  for (const on of span("2026-09", 1, 30)) for (const s of SESSIONS) milk(db, on, s, { [a]: 4, [house]: 2 });
  for (const on of span("2026-10", 1, 31)) for (const s of SESSIONS) milk(db, on, s, { [a]: 6, [house]: 2 });
  pay(db, a, "2026-10-01", 4_200_000);
  return { db, a, house };
}
export const pay = (db: Db, destination_id: string, occurred_on: string, amount_minor: number, method: "cash" | "adjustment" = "cash") =>
  recordPayment(db, { destination_id, occurred_on, amount_minor, method, note: method === "adjustment" ? "agreed" : null, recorded_by: "test" });

export const feed = (db: Db, entity: Parameters<typeof feedSave>[1], b: Record<string, unknown>) =>
  feedSave(db, entity, { revision: 0, ...BY, ...b });
export const feedDay = (db: Db, on: string, complete = true) =>
  feed(db, "daily", {
    on, lines: [], fresh_status: "none",
    additional_status: complete ? "none" : "unknown", assessment: "not_applicable",
  });

/** The plain value of a table's cell, whatever kind it carries. */
export const plain = (c: Cell): CellValue => (c !== null && typeof c === "object" ? c.value : c);
/** Read a table the way a person does: by its headings. */
export function read(t: SheetTable) {
  const at = (heading: string) => {
    const i = t.columns.findIndex((c) => c.heading === heading);
    if (i < 0) throw new Error(`${t.name} has no "${heading}" column`);
    return i;
  };
  const rows = t.rows.map((r) => r.map(plain));
  return {
    rows,
    headings: t.columns.map((c) => c.heading),
    notes: t.notes.join(" "),
    col: (heading: string) => rows.map((r) => r[at(heading)]),
    sum: (heading: string) => rows.reduce((n, r) => n + Number(r[at(heading)] ?? 0), 0),
    /** The rows holding every given value, as `{ heading: value }`. */
    where: (...values: CellValue[]) =>
      rows.filter((r) => values.every((v) => r.includes(v))).map((r) => Object.fromEntries(t.columns.map((c, i) => [c.heading, r[i]]))),
  };
}
