import assert from "node:assert/strict";
import test from "node:test";
import { analytics } from "./analytics";
import { freshDb } from "./fixtures";
import { feedSave, type FeedData } from "./feed";
import { addEngagement, addPerson } from "./people";
import { saveRun, setTerm } from "./payroll";

// Farm time is UTC+5, so this is the afternoon of 10 October.
const now = new Date("2026-10-10T10:00:00Z");
const by = { source_form: "direct_entry" as const, recorded_by: "test" };

function farm() {
  const db = freshDb();
  const save = (e: Parameters<typeof feedSave>[1], b: FeedData) =>
    feedSave(db, e, { revision: 0, ...by, source_ref: "test", ...b }) as { id: string };
  const item = (label: string) => save("items", { label, category: "concentrate", archived: false }).id;
  const khal = item("Khal"), chokar = item("Chokar");
  const buy = (item_id: string, on: string, quantity: number, goods_minor: number, more: FeedData = {}) =>
    save("purchases", { item_id, on, quantity, unit: "kg", pricing: "total", goods_minor, ...more });
  const jobs = ["one", "two"].map((n) => {
    const person_id = addPerson(db, { identifier: n, name: n, recorded_by: "test" }).id;
    const e = addEngagement(db, { person_id, kind: "permanent", role: "milker", started_on: "2026-09-01", recorded_by: "test" });
    setTerm(db, { engagement_id: e.id, effective_from: "2026-09-01", cash_minor: 100000, cash_period: "month", recorded_by: "test" });
    return e.id;
  });
  const pay = (from_on: string, to_on: string) =>
    saveRun(db, { from_on, to_on, entries: jobs.map((engagement_id) => ({ engagement_id, amount_minor: 100000 })), provenance: by });
  const read = (q = {}) => analytics(db, { view: "month", on: "2026-10-10", ...q }, now);
  return { db, khal, chokar, buy, save, pay, read };
}

test("a month lists each feed by name, with its quantity and unit cost", () => {
  const f = farm();
  f.buy(f.khal, "2026-10-02", 40, 450000);
  f.buy(f.khal, "2026-10-09", 40, 470000, { transport_minor: 20000 });
  f.buy(f.chokar, "2026-10-05", 60, 560000);
  f.buy(f.khal, "2026-09-30", 40, 999900);
  const c = f.read().costs;
  assert.deepEqual(c.rows.map((r) => [r.label, r.count, r.quantity, r.unit, r.amountMinor, r.unitCostMinor]), [
    ["Khal", 2, 80, "kg", 940000, 11750],
    ["Chokar", 1, 60, "kg", 560000, 9333],
  ]);
  assert.equal(c.totals.feedMinor, 1500000);
  assert.equal(c.totals.totalMinor, 1500000);
  f.db.close();
});

test("wages count in their month, and a month without them says how many are missing", () => {
  const f = farm();
  f.pay("2026-09-01", "2026-09-30");
  f.buy(f.khal, "2026-10-02", 40, 450000);
  const r = f.read();
  assert.equal(r.costs.totals.wagesMinor, null);
  assert.equal(r.costs.totals.wagesMissing, 2);
  const sept = f.read({ on: "2026-09-10" }).costs;
  assert.equal(sept.totals.wagesMinor, 200000);
  assert.equal(sept.totals.wagesMissing, 0);
  assert.deepEqual(sept.rows.map((x) => [x.kind, x.count]), [["wages", 2]]);
  // The month table is the same figures, and starts at the first cost.
  assert.deepEqual(r.milkOut.months.map((m) => m.month), ["2026-09", "2026-10"]);
  assert.deepEqual(r.milkOut.months.map((m) => m.costs), [sept.totals, r.costs.totals]);
  f.db.close();
});

test("a month that has not started owes no wages", () => {
  const f = farm();
  assert.equal(f.read({ on: "2026-11-10" }).costs.totals.wagesMissing, 0);
  f.db.close();
});

test("the wages row names its month, so its link can open that month's payroll", () => {
  const f = farm();
  f.pay("2026-09-01", "2026-09-30");
  f.buy(f.khal, "2026-09-02", 40, 450000);
  const rows = f.read({ on: "2026-09-10" }).costs.rows;
  assert.deepEqual(rows.map((r) => [r.kind, r.month]), [["feed", null], ["wages", "2026-09"]]);
  f.db.close();
});

test("a week or a day leaves a monthly wage out and says so", () => {
  const f = farm();
  f.pay("2026-09-01", "2026-09-30");
  // 31 August to 6 September: the wage starts inside this week.
  const week = f.read({ view: "week", on: "2026-09-02" }).costs;
  assert.equal(week.totals.wagesMinor, null);
  assert.equal(week.totals.wagesMissing, 0);
  assert.equal(week.wagesLeftOut, 2);
  f.db.close();
});

test("a missing price is counted and left out, never zero", () => {
  const f = farm();
  f.buy(f.khal, "2026-10-02", 40, 450000);
  f.save("purchases", { item_id: f.khal, on: "2026-10-03", quantity: null, pricing: "unknown" });
  const c = f.read().costs;
  assert.equal(c.totals.feedMinor, 450000);
  assert.equal(c.totals.unpriced, 1);
  assert.equal(c.rows[0].unitCostMinor, null);
  assert.equal(c.rows[0].quantity, null);
  f.db.close();
});

test("a purchase known by its month counts in the month, not in a day of it", () => {
  const f = farm();
  f.buy(f.khal, "2026-09-01", 40, 450000, { on_precision: "month" });
  assert.equal(f.read({ on: "2026-09-10" }).costs.totals.feedMinor, 450000);
  const day = f.read({ view: "day", on: "2026-09-01" }).costs;
  assert.equal(day.totals.feedMinor, null);
  assert.equal(day.monthOnlyLeftOut, 1);
  f.db.close();
});

test("a picked day shows that day's costs, and a session does not split them", () => {
  const f = farm();
  f.buy(f.khal, "2026-10-02", 40, 450000);
  f.buy(f.chokar, "2026-10-05", 60, 560000);
  const c = f.read({ detailOn: "2026-10-02", detailSession: "all", session: "morning" }).costs;
  assert.deepEqual(c.rows.map((r) => r.label), ["Khal"]);
  assert.equal(c.totals.totalMinor, 450000);
  f.db.close();
});

test("crop expenses are their own row", () => {
  const f = farm();
  const crop = f.save("crops", { label: "Maize", plot: "East", acreage: 1, status: "growing", archived: false });
  f.save("expenses", { crop_id: crop.id, on: "2026-10-03", category: "seed", amount_minor: 150000 });
  const c = f.read().costs;
  assert.deepEqual(c.rows.map((r) => [r.kind, r.label, r.amountMinor]), [["crop", "Maize", 150000]]);
  assert.equal(c.totals.cropsMinor, 150000);
  f.db.close();
});
