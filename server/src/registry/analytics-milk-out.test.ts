import assert from "node:assert/strict";
import test from "node:test";
import { analytics } from "./analytics";
import { freshDb } from "./fixtures";
import { addDestination, setPrice } from "./destinations";
import { saveDispatchSession } from "./dispatch";
import type { Db } from "./schema";

// Farm time is UTC+5, so this is the afternoon of 10 October.
const now = new Date("2026-10-10T10:00:00Z");
const by = { source_form: "direct_entry" as const, recorded_by: "test" };

/** One dodhi (Rs 7,000 / 40 L), the house, and an occasional taker. No animals. */
function farm() {
  const db = freshDb();
  const add = (name: string, kind: "dodhi" | "home" | "other", standing: boolean) =>
    addDestination(db, {
      name, kind, standing, started_on: "2026-09-01", recorded_by: "test",
      ...(kind === "other" ? { billable: false } : {}),
    }).id;
  const ids = { buyer: add("Buyer", "dodhi", true), home: add("House", "home", true), free: add("Free", "other", false) };
  setPrice(db, { destination_id: ids.buyer, effective_from: "2026-09-01", price_minor: 700000, price_unit_litres: 40, recorded_by: "test" });
  return { db, ...ids };
}
function day(f: ReturnType<typeof farm>, on: string, buyer: number, home = 2, sessions: ("morning" | "evening")[] = ["morning", "evening"]) {
  for (const session of sessions)
    saveDispatchSession(f.db, {
      occurred_on: on, session, provenance: by,
      entries: [
        { destination_id: f.buyer, status: "taken", litres: buyer },
        { destination_id: f.home, status: "taken", litres: home },
      ],
    });
}
const range = (m: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `2026-${m}-${String(from + i).padStart(2, "0")}`);
const month = (db: Db, q = {}) => analytics(db, { view: "month", on: "2026-10-10", ...q }, now);

test("milk out, sales and price need no animal and no measured milking", () => {
  const f = farm();
  for (const on of range("09", 1, 30)) day(f, on, 4);
  for (const on of range("10", 1, 9)) day(f, on, 6);
  const r = month(f.db), p = r.milkOut.period;
  assert.equal(r.metrics.produced, null);
  assert.equal(p.dispatched, 9 * 16);
  assert.equal(p.sold, 9 * 12);
  assert.equal(p.salesMinor, 9 * 12 * 17500);
  assert.equal(p.averagePriceMinor, 17500);
  assert.equal(p.soldPct, 75);
  assert.equal(p.litresPerDay, 16);
  // The period, its days, its buyers and its month are one set of figures.
  assert.equal(r.metrics.salesMinor, p.salesMinor);
  assert.equal(r.buckets.reduce((n, b) => n + (b.salesMinor ?? 0), 0), p.salesMinor);
  assert.equal(r.milkOut.takers.reduce((n, t) => n + (t.salesMinor ?? 0), 0), p.salesMinor);
  assert.equal(r.milkOut.months.at(-1)!.salesMinor, p.salesMinor);
  assert.deepEqual(r.milkOut.takers.map((t) => t.salesPct), [100, null]);
  f.db.close();
});

test("compares finished days with the same days of the month before, per day", () => {
  const f = farm();
  for (const on of range("09", 1, 9)) day(f, on, 4);
  for (const on of range("09", 10, 30)) day(f, on, 40);
  for (const on of range("10", 1, 9)) day(f, on, 6);
  const c = month(f.db).milkOut.comparison;
  assert.deepEqual([c.from, c.to, c.previousFrom, c.previousTo], ["2026-10-01", "2026-10-09", "2026-09-01", "2026-09-09"]);
  assert.equal(c.reason, null);
  assert.equal(c.litresPct, (100 * (16 - 12)) / 12);
  assert.equal(c.salesPct, 50);
  assert.equal(c.pricePct, 0);
  const buyer = month(f.db).milkOut.takers[0];
  assert.deepEqual([buyer.previousLitresPerDay, buyer.litresPerDay], [8, 12]);
  f.db.close();
});

test("an unfinished today counts in the total but not in the daily average", () => {
  const f = farm();
  for (const on of range("10", 1, 9)) day(f, on, 6);
  day(f, "2026-10-10", 6, 2, ["morning"]);
  const p = month(f.db).milkOut.period;
  assert.equal(p.dispatched, 9 * 16 + 8);
  assert.equal(p.days, 9);
  assert.equal(p.litresPerDay, 16);
  assert.equal(p.missing, 0);
  day(f, "2026-10-10", 6, 2, ["evening"]);
  assert.equal(month(f.db).milkOut.period.days, 10);
  f.db.close();
});

test("withholds a comparison, with its reason, when a period is empty or has gaps", () => {
  const f = farm();
  for (const on of range("10", 1, 9)) day(f, on, 6);
  let c = month(f.db).milkOut.comparison;
  assert.match(c.reason!, /no milk was recorded/);
  assert.equal(c.litresPct, null);
  for (const on of range("09", 1, 8)) day(f, on, 4);
  c = month(f.db).milkOut.comparison;
  assert.match(c.reason!, /answers are missing/);
  assert.equal(month(f.db).milkOut.takers[0].previousLitresPerDay, null);
  f.db.close();
});

test("sold milk without a price makes sales missing, never a smaller sum", () => {
  const f = farm();
  for (const on of range("10", 1, 9)) day(f, on, 6);
  f.db.prepare("UPDATE registry_dispatches SET price_minor=NULL, price_unit_litres=NULL WHERE destination_id=? AND occurred_on='2026-10-03'").run(f.buyer);
  const r = month(f.db);
  assert.equal(r.milkOut.period.salesMinor, null);
  assert.equal(r.milkOut.period.averagePriceMinor, null);
  assert.equal(r.milkOut.period.unpricedLitres, 12);
  assert.equal(r.milkOut.takers[0].salesMinor, null);
  assert.equal(r.milkOut.takers[0].salesPct, null);
  assert.equal(r.milkOut.period.sold, 108);
  f.db.close();
});

test("months start at the first record, ignore the chosen period and follow the session", () => {
  const f = farm();
  for (const on of range("09", 1, 30)) day(f, on, 4);
  for (const on of range("10", 1, 9)) day(f, on, 6);
  const m = analytics(f.db, { view: "day", on: "2026-09-02" }, now).milkOut.months;
  assert.deepEqual(m.map((x) => [x.month, x.inProgress, x.litresPerDay]), [["2026-09", false, 12], ["2026-10", true, 16]]);
  assert.equal(month(f.db, { session: "morning" }).milkOut.months[0].litresPerDay, 6);
  f.db.close();
});

test("a picked day narrows the takers to that day, without a comparison", () => {
  const f = farm();
  for (const on of range("09", 1, 30)) day(f, on, 4);
  for (const on of range("10", 1, 9)) day(f, on, 6);
  const r = month(f.db, { detailOn: "2026-10-04" });
  assert.equal(r.milkOut.takers[0].litres, 12);
  assert.equal(r.milkOut.detail!.salesMinor, 12 * 17500);
  assert.equal(month(f.db).milkOut.detail, null);
  assert.equal(r.milkOut.takers[0].previousLitresPerDay, null);
  assert.equal(r.milkOut.period.sold, 108);
  f.db.close();
});

test("with one session chosen, a picked day shows that session only", () => {
  const f = farm();
  day(f, "2026-10-04", 6, 2, ["morning"]);
  day(f, "2026-10-04", 5, 2, ["evening"]);
  // The page sends "all" for a picked day: the day, not both of its sessions.
  const r = month(f.db, { session: "morning", detailOn: "2026-10-04", detailSession: "all" });
  assert.equal(r.milkOut.detail!.dispatched, 8);
  assert.equal(r.milkOut.detail!.salesMinor, 6 * 17500);
  assert.equal(r.milkOut.takers[0].litres, 6);
  assert.equal(r.buckets.find((b) => b.on === "2026-10-04")!.dispatched, 8);
  // Without a session chosen, a session can still be picked.
  assert.equal(month(f.db, { detailOn: "2026-10-04", detailSession: "evening" }).milkOut.detail!.dispatched, 7);
  f.db.close();
});

test("a finished month is compared with the whole month before, whatever its length", () => {
  const f = farm();
  for (const on of range("10", 1, 30)) day(f, on, 4);
  day(f, "2026-10-31", 35);
  for (const on of range("11", 1, 30)) day(f, on, 6);
  const c = analytics(f.db, { view: "month", on: "2026-11-10" }, new Date("2026-12-05T10:00:00Z")).milkOut.comparison;
  assert.deepEqual([c.from, c.to, c.previousFrom, c.previousTo], ["2026-11-01", "2026-11-30", "2026-10-01", "2026-10-31"]);
  const before = (30 * 12 + 74) / 31;
  assert.ok(Math.abs(c.litresPct! - (100 * (16 - before)) / before) < 1e-9);
  f.db.close();
});

test("a free milk day is one note, and occasional milk keeps its own", () => {
  const f = farm();
  for (const session of ["morning", "evening"] as const)
    saveDispatchSession(f.db, {
      occurred_on: "2026-10-05", session, provenance: by,
      entries: [
        { destination_id: f.buyer, status: "none", reason: "Free milk day" },
        { destination_id: f.home, status: "none", reason: "Free milk day" },
        { destination_id: f.free, status: "taken", litres: 3, note: "Usual amounts" },
      ],
    });
  assert.deepEqual(month(f.db).milkOut.notes, [
    { on: "2026-10-05", names: ["Buyer", "House"], litres: null, text: "Free milk day" },
    { on: "2026-10-05", names: ["Free"], litres: 6, text: "Usual amounts" },
  ]);
  f.db.close();
});

test("no records at all gives no figures, no months and no zeros", () => {
  const f = farm();
  const o = month(f.db).milkOut;
  assert.deepEqual(o.months, []);
  assert.deepEqual(o.takers, []);
  assert.deepEqual([o.period.dispatched, o.period.salesMinor, o.period.litresPerDay], [null, null, null]);
  f.db.close();
});
