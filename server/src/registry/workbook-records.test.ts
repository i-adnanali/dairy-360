import assert from "node:assert/strict";
import test from "node:test";
import { costs } from "./analytics-costs";
import { addFeedFixtures } from "./feed-fixtures";
import { addAcquired, addDryOff, addLabour, calve, cleanHerd, freshDb, herdWithCorrection } from "./fixtures";
import { healthSave } from "./health";
import { addHealthFixtures } from "./health-fixtures";
import { saveMilkingSession } from "./milking";
import { rebuild } from "./projectStore";
import type { Db } from "./schema";
import { BY, NOW, farm, feed, feedDay, milk, read, taker } from "./workbook-fixtures";
import { monthWorkbook } from "./workbook-records";
import { costData, workbookCheck } from "./workbook-scope";

const TABS = ["Summary", "Months", "Milk by day", "Milk entries", "Buyers", "Wages", "Payments", "Feed and crops", "Feeding days", "Herd", "Herd events", "Milking", "Health"];
const sheet = (db: Db, name: string, q: Record<string, unknown> = {}, now = NOW) =>
  read(monthWorkbook(db, q, now).sheets.find((s) => s.name === name)!);
/** The awkward herd, feed, health and one buyer, all in October. */
function full() {
  const db = cleanHerd(), a = taker(db, "Buyer A", "dodhi", false);
  milk(db, "2026-10-01", "morning", { [a]: 5 });
  addFeedFixtures(db, "2026-10-20");
  addHealthFixtures(db, "2026-10-20");
  addLabour(db, { startedOn: "2026-10-01" });
  return db;
}
const crop = (db: Db) => feed(db, "crops", { label: "Berseem", plot: "East", acreage: 2, status: "cutting", archived: false });

test("13 tabs, always, in order, with every row as wide as its headings", () => {
  for (const db of [freshDb(), full()]) {
    for (const q of [{}, { range: "all" }]) {
      const { sheets } = monthWorkbook(db, q, NOW);
      assert.deepEqual(sheets.map((s) => s.name), TABS);
      for (const s of sheets) for (const r of s.rows) assert.equal(r.length, s.columns.length, s.name);
    }
    db.close();
  }
});
test("an empty farm has no rows after Summary", () => {
  const db = freshDb();
  for (const s of monthWorkbook(db, {}, NOW).sheets.slice(1)) assert.deepEqual(s.rows, [], s.name);
  db.close();
});
test("the headings of the record tabs", () => {
  const db = freshDb(), h = (name: string) => sheet(db, name).headings;
  assert.deepEqual(h("Feed and crops"), ["Date", "Kind", "Item or crop", "Supplier or buyer", "Quantity", "Unit", "Cost", "Fodder sold for", "Fodder money received", "Note"]);
  assert.deepEqual(h("Feeding days"), ["Date", "Item", "Quantity", "Unit", "Given to", "Source", "Supply", "Record", "Note"]);
  assert.deepEqual(h("Herd"), ["Number", "Name", "Tag", "Status", "Born", "Calvings"]);
  assert.deepEqual(h("Herd events"), ["Date", "Animal", "Event", "Details", "Note", "Source"]);
  assert.deepEqual(h("Milking"), ["Date", "Session", "Animal", "Answer", "Litres", "Reason", "Note"]);
  assert.deepEqual(h("Health"), ["Date", "Animal", "Kind", "Details", "Status", "Cost", "Note"]);
  db.close();
});
test("a purchase known by its month is in that month, dated Oct 2026, and not in the next", () => {
  const f = farm(), item = feed(f.db, "items", { label: "Khal", category: "concentrate", archived: false });
  feed(f.db, "purchases", { item_id: item.id, on: "2026-10-01", on_precision: "month", supplier: "Shop", quantity: 2, unit: "bag", pricing: "total", goods_minor: 900_000, notes: "=1+1" });
  assert.deepEqual(sheet(f.db, "Feed and crops").rows, [["Oct 2026", "Feed purchase", "Khal", "Shop", 2, "bag", 900_000, null, null, "=1+1"]]);
  assert.deepEqual(sheet(f.db, "Feed and crops", { month: "2026-11" }).rows, []);
  assert.deepEqual(sheet(f.db, "Feed and crops", { month: "2026-09" }).rows, []);
  assert.equal(sheet(f.db, "Feed and crops", { range: "all" }).rows.length, 1);
  f.db.close();
});
test("purchase and crop costs add up to Analytics' feed and crop costs", () => {
  const db = full(), t = costs(costData(db), "2026-10-01", "2026-10-31", "2026-11-03").totals;
  const rows = sheet(db, "Feed and crops").rows;
  const of = (kind: string) => rows.filter((r) => String(r[1]).startsWith(kind)).reduce((n, r) => n + Number(r[6] ?? 0), 0);
  assert.ok(t.feedMinor! > 0 && t.cropsMinor! > 0);
  assert.equal(of("Feed purchase"), t.feedMinor);
  assert.equal(of("Crop cost"), t.cropsMinor);
  assert.equal(sheet(db, "Feed and crops").where("Crop cost: seed")[0]["Item or crop"], "Seasonal maize");
  db.close();
});
test("fodder sales: no rate has no amount, and no date is counted as left out", () => {
  const f = farm(), c = crop(f.db);
  const sale = feed(f.db, "sales", { crop_id: c.id, buyer: "Neighbour", kanals: 3, rate_minor: 1_000_000, agreed_on: "2026-10-01", agreed_precision: "month" });
  feed(f.db, "sales", { crop_id: c.id, buyer: "Cousin", kanals: 1, rate_minor: null, agreed_on: "2026-10-12", agreed_precision: "day" });
  feed(f.db, "sales", { crop_id: c.id, buyer: "Undated", kanals: 2, rate_minor: 1_000_000 });
  feed(f.db, "sale_payments", { sale_id: sale.id, on: "2026-10-15", amount_minor: 500_000, method: "cash" });
  const oct = sheet(f.db, "Feed and crops");
  assert.deepEqual(oct.rows, [
    ["Oct 2026", "Fodder sale", "Berseem", "Neighbour", 3, "kanals", null, 3_000_000, null, null],
    ["2026-10-12", "Fodder sale", "Berseem", "Cousin", 1, "kanals", null, null, null, null],
    ["2026-10-15", "Fodder payment", "Berseem", "Neighbour", null, null, null, null, 500_000, null],
  ]);
  assert.match(oct.notes, /1 fodder sale with no exact month is left out\. Everything includes it\./);
  const all = sheet(f.db, "Feed and crops", { range: "all" });
  assert.equal(all.where("Undated")[0].Date, null);
  assert.ok(!all.notes.includes("left out"));
  // Never among the milk money.
  const text = JSON.stringify(monthWorkbook(f.db, {}, NOW).sheets.slice(0, 7));
  for (const word of ["Neighbour", "Cousin", "3000000"]) assert.ok(!text.includes(word), word);
  f.db.close();
});
test("feeding days: who got what, from where, and a day with nothing given still has a row", () => {
  const db = full();
  feedDay(db, "2026-10-25");
  const days = sheet(db, "Feeding days"), on = (item: string) => days.where("2026-10-20", item)[0];
  assert.deepEqual([on("Fresh fodder")["Given to"], on("Fresh fodder").Source, on("Fresh fodder").Supply, on("Fresh fodder").Record], ["not stated", "Seasonal maize, bought", "enough", "complete"]);
  assert.deepEqual([on("Khall")["Given to"], on("Khall").Source, on("Khall").Quantity, on("Khall").Note], ["milking animals", "unknown", null, "water mixed"]);
  assert.match(String(on("Ginger")["Given to"]), /^BD-\d{4}/);
  assert.match(String(on("Ginger").Note), /^Operator-stated addition for this animal/);
  assert.deepEqual(days.where("2026-10-25")[0], { Date: "2026-10-25", Item: null, Quantity: null, Unit: null, "Given to": null, Source: null, Supply: "no fresh fodder given", Record: "complete", Note: null });
  assert.equal(days.where("2026-10-19")[0].Record, "partial");
  db.close();
});
test("herd events: a corrected one once, year-only ones only in everything", () => {
  const { db } = herdWithCorrection(), a = taker(db, "Buyer A", "dodhi", false, "2019-01-01");
  milk(db, "2019-01-05", "morning", { [a]: 5 });
  const all = sheet(db, "Herd events", { range: "all" });
  assert.deepEqual(all.where("Calved").map((r) => r.Date), ["May 2023"]);
  assert.match(String(all.where("Calved")[0].Details), /^calf BD-\d{4}, female, live$/);
  assert.match(String(all.where("Calved")[0].Note), /date corrected from April/);
  assert.equal(all.where("Acquired")[0].Date, "2019");
  const jan = sheet(db, "Herd events", { month: "2019-01" });
  assert.deepEqual(jan.rows, []);
  assert.match(jan.notes, /1 herd event known only by its year is left out\. Everything includes it\./);
  assert.ok(!sheet(db, "Herd events", { month: "2020-01" }).notes.includes("left out"));
  assert.equal(sheet(db, "Herd events", { month: "2023-05" }).where("Calved").length, 1);
  db.close();
});
test("herd events from before the first month are in everything", () => {
  const db = full(), events = sheet(db, "Herd events", { range: "all" });
  assert.deepEqual(events.where("Left the farm", "BD-0004").map((r) => [r.Date, r.Details]), [["May 2024", "sold"]]);
  assert.equal(events.where("Note")[0].Details, "limping on the near hind, watch her");
  assert.equal(events.where("Note")[0].Source, "Daily herd sheet");
  assert.equal(events.where("Note")[0].Animal, "BD-0001 Noor");
  assert.equal(events.where("Dried off")[0].Details, "scheduled");
  db.close();
});
test("the herd uses the farm's words, and says which day it is from", () => {
  const db = freshDb();
  const add = (id: string, sex: "female" | "male", birth: string) =>
    addAcquired(db, { id, sex, name: id === "BD-0001" ? "Noor" : null, acquired_on: birth, acquired_precision: "day", birth_on: birth, birth_precision: id === "BD-0002" ? "year" : "day" });
  add("BD-0001", "female", "2020-01-01");
  add("BD-0002", "female", "2020-01-01");
  add("BD-0003", "female", "2020-01-01");
  add("BD-0004", "female", "2026-08-01");
  add("BD-0005", "male", "2026-08-01");
  add("BD-0006", "male", "2020-01-01");
  calve(db, { dam_id: "BD-0001", on: "2026-07-01", precision: "day", sex: "male" });
  calve(db, { dam_id: "BD-0002", on: "2025-07-01", precision: "day", sex: "male" });
  addDryOff(db, { animal_id: "BD-0002", on: "2026-05-01", precision: "day" });
  rebuild(db, { asOf: "2026-11-03" });
  const h = sheet(db, "Herd"), status = (id: string) => h.where(id)[0].Status;
  assert.deepEqual(["BD-0001", "BD-0002", "BD-0003", "BD-0004", "BD-0005", "BD-0006"].map(status),
    ["majj · in milk", "majj · dry", "choti", "katti", "katta", "sandda"]);
  assert.deepEqual([h.where("BD-0001")[0].Name, h.where("BD-0001")[0].Calvings, h.where("BD-0001")[0].Born, h.where("BD-0002")[0].Born], ["Noor", 1, "2020-01-01", "2020"]);
  assert.match(h.notes, /As the herd stands on 3 Nov 2026, not at the end of the month\./);
  db.close();
});
test("milking: not measured is not zero", () => {
  const db = cleanHerd();
  const [one, two] = (db.prepare("SELECT animal_id FROM registry_lactations WHERE ended_on IS NULL ORDER BY animal_id").all() as { animal_id: string }[]).map((r) => r.animal_id);
  saveMilkingSession(db, { occurred_on: "2026-10-05", session: "morning", provenance: BY, entries: [
    { animal_id: one, status: "measured", yield_litres: 7.5 }, { animal_id: two, status: "milked_not_measured" }] });
  saveMilkingSession(db, { occurred_on: "2026-10-05", session: "evening", provenance: BY, entries: [
    { animal_id: one, status: "not_milked", reason: "under treatment" }] });
  const m = sheet(db, "Milking");
  assert.deepEqual(m.col("Answer"), ["measured", "milked, not measured", "not milked"]);
  assert.deepEqual(m.col("Litres"), [7.5, null, null]);
  assert.deepEqual(m.col("Reason"), [null, null, "under treatment"]);
  db.close();
});
test("health: no voided records or medicine list; tasks by due date; a rupee cost is money", () => {
  const db = full(), visit = (db.prepare("SELECT id FROM registry_health_records WHERE entity='visits' LIMIT 1").get() as { id: string }).id;
  healthSave(db, "costs", { occurred_on: "2026-10-18", date_precision: "day", visit_id: visit, amount_minor: 2000, currency: "USD", recorded_by: "test", source_form: "direct_entry" });
  const h = sheet(db, "Health");
  const text = JSON.stringify(h.rows);
  assert.ok(!text.includes("Entered-in-error"));
  assert.ok(!h.col("Kind").includes("Product"));
  assert.deepEqual(h.where("Fixture upcoming")[0], { Date: "2026-10-23", Animal: h.where("Fixture upcoming")[0].Animal, Kind: "Task", Details: "Fixture upcoming", Status: "pending", Cost: null, Note: null });
  assert.equal(h.sum("Cost"), 125_000 + 200_000);
  assert.ok(h.rows.some((r) => String(r[3]).includes("USD 20.00") && r[5] === null));
  assert.ok(h.where("Oct 2026").some((r) => r.Kind === "Vaccine" && String(r.Details).startsWith("Historical vaccine")));
  assert.equal(h.where("Fixture missed")[0].Status, "missed");
  assert.equal(h.where("Vet visit")[0].Note, "by Dr Fixture");
  // Plans have no date of their own: they were typed in after October.
  assert.ok(!h.col("Kind").includes("Plan"));
  assert.match(h.notes, /A plan is dated by the day it was entered\./);
  // Nothing from Health reaches the costs.
  assert.match(String(sheet(db, "Summary").where("Total costs")[0].Note), /Health tab only/);
  db.close();
});
test("a plan stays in the month it was entered, also when it is finished later", (t) => {
  const db = cleanHerd(), animal_id = (db.prepare("SELECT id FROM registry_animals LIMIT 1").get() as { id: string }).id;
  milk(db, "2026-10-01", "morning", { [taker(db, "House", "home")]: 1 });
  const by = { recorded_by: "test", source_form: "direct_entry" };
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-10T08:00:00Z") });
  const plan = healthSave(db, "plans", { ...by, animal_id, kind: "treatment", instructions: "Five days of mineral mix", prescriber: "Dr Test", status: "active" });
  t.mock.timers.setTime(Date.parse("2026-11-02T08:00:00Z"));
  healthSave(db, "plans", { ...by, status: "completed", expected_revision: plan.revision, correction_reason: "done" }, plan.id);
  assert.deepEqual(sheet(db, "Health", { month: "2026-10" }).where("Plan").map((r) => [r.Date, r.Status]), [["2026-10-10", "completed"]]);
  assert.deepEqual(sheet(db, "Health", { month: "2026-11" }).where("Plan"), []);
  assert.ok(!workbookCheck(db, { month: "2026-10" }, NOW).noRecord.includes("health"));
  db.close();
});
