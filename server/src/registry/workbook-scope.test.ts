import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { addHealthFixtures } from "./health-fixtures";
import { addLabour, addMilkings, cleanHerd, freshDb } from "./fixtures";
import { harnessApp } from "./harness";
import { saveRun } from "./payroll";
import { recordWagePayment } from "./wages";
import { dateCell, inScope, leftOut, workbookCheck, workbookScope } from "./workbook-scope";
import { BY, NOW, farm, feed, feedDay, milk, pay, span, taker } from "./workbook-fixtures";

const forget = (f: ReturnType<typeof farm>, on: string, session: string, id = f.a) =>
  f.db.prepare("DELETE FROM registry_dispatches WHERE occurred_on=? AND session=? AND destination_id=?").run(on, session, id);
const has = (open: string[], text: string) => assert.ok(open.includes(text), `${text}\nnot in\n${open.join("\n")}`);

test("opens on the last finished month, and names the files", () => {
  const f = farm(), check = (q = {}) => workbookCheck(f.db, q, NOW);
  assert.equal(check().month, "2026-10");
  assert.equal(check().label, "October 2026");
  assert.equal(check().allLabel, "September to November 2026");
  assert.deepEqual([check().firstMonth, check().currentMonth], ["2026-09", "2026-11"]);
  assert.equal(check().filename, "dairy-360-2026-10.xlsx");
  assert.equal(check().inProgress, false);
  assert.equal(check({ month: "2026-11" }).filename, "dairy-360-2026-11-so-far.xlsx");
  assert.equal(check({ month: "2026-11" }).inProgress, true);
  assert.equal(check({ range: "all" }).filename, "dairy-360-2026-09-to-2026-11.xlsx");
  assert.equal(check({ range: "all" }).label, "September to November 2026");
  f.db.close();
});
test("a label across a year boundary names both years", () => {
  const db = freshDb(), a = taker(db, "Buyer A", "dodhi", true, "2026-12-01");
  milk(db, "2026-12-31", "morning", { [a]: 5 });
  const s = workbookScope(db, { range: "all" }, new Date("2027-01-05T10:00:00Z"));
  assert.equal(s.label, "December 2026 to January 2027");
  assert.equal(s.month, "2026-12");
  assert.deepEqual(s.months, ["2026-12", "2027-01"]);
  assert.deepEqual([s.from, s.to, s.finished], ["2026-12-01", "2027-01-05", "2027-01-04"]);
  db.close();
});
test("an empty farm opens on the current month", () => {
  const db = freshDb(), c = workbookCheck(db, {}, NOW);
  assert.deepEqual([c.month, c.firstMonth, c.allLabel, c.open], ["2026-11", "2026-11", "November 2026", []]);
  assert.equal(workbookCheck(db, { range: "all" }, NOW).filename, "dairy-360-2026-11-so-far.xlsx");
  db.close();
});
test("the first day of a month has no finished day yet", () => {
  const f = farm(), s = workbookScope(f.db, { month: "2026-11" }, new Date("2026-11-01T10:00:00Z"));
  assert.deepEqual([s.finished, s.until, s.to], [null, "2026-11-01", "2026-11-30"]);
  assert.deepEqual(workbookCheck(f.db, { month: "2026-11" }, new Date("2026-11-01T10:00:00Z")).open, []);
  f.db.close();
});
test("refuses a month outside the records", () => {
  const f = farm(), check = (q: object) => () => workbookCheck(f.db, { ...q }, NOW);
  assert.throws(check({ month: "2026-12" }), /December 2026 has not started yet/);
  assert.throws(check({ month: "2026-08" }), /no records before September 2026/);
  assert.throws(check({ month: "2026-13" }), /Choose a month/);
  assert.throws(check({ month: "October" }), /Choose a month/);
  assert.throws(check({ range: "week" }), /Choose this month or everything/);
  f.db.close();
});
test("names the unanswered milk sessions, oldest first", () => {
  const f = farm();
  forget(f, "2026-10-15", "morning");
  forget(f, "2026-10-14", "evening");
  has(workbookCheck(f.db, {}, NOW).open, "2 milk sessions have a buyer with no answer: 14 Oct evening, 15 Oct morning");
  f.db.close();
});
test("counts past the 14 sessions the reconcile list holds", () => {
  const f = farm();
  for (const on of span("2026-10", 1, 10)) for (const s of ["morning", "evening"]) forget(f, on, s);
  has(workbookCheck(f.db, {}, NOW).open,
    "20 milk sessions have a buyer with no answer: 8 Oct evening, 9 Oct morning, 9 Oct evening, 10 Oct morning, 10 Oct evening and 15 earlier");
  f.db.close();
});
test("today's unfinished sessions are not gaps", () => {
  const f = farm();
  for (const on of span("2026-11", 1, 2)) for (const s of ["morning", "evening"] as const) milk(f.db, on, s, { [f.a]: 6, [f.house]: 2 });
  milk(f.db, "2026-11-03", "morning", { [f.a]: 6, [f.house]: 2 });
  assert.deepEqual(workbookCheck(f.db, { month: "2026-11" }, NOW).open, []);
  forget(f, "2026-11-02", "evening");
  has(workbookCheck(f.db, { month: "2026-11" }, NOW).open, "1 milk session has a buyer with no answer: 2 Nov evening");
  f.db.close();
});
test("a buyer who owes and has not paid since is open; one who paid since is not", () => {
  const f = farm(), open = (q = {}) => workbookCheck(f.db, q, NOW).open;
  const line = "1 buyer still owes, with no payment since October 2026 ended: Buyer A";
  has(open(), line);
  has(open({ range: "all" }), line);
  pay(f.db, f.a, "2026-11-02", -1000, "adjustment");
  has(open(), line);
  // A month in progress is not judged: nobody is late yet.
  assert.ok(!open({ month: "2026-11" }).some((o) => o.includes("owes")));
  pay(f.db, f.a, "2026-11-02", 1000);
  assert.deepEqual(open(), []);
  // September was paid on 1 October.
  assert.deepEqual(open({ month: "2026-09" }), []);
  f.db.close();
});
test("staff wages: missing, then owed", () => {
  const f = farm(), open = () => workbookCheck(f.db, {}, NOW).open;
  const l = addLabour(f.db, { startedOn: "2026-10-01" });
  has(open(), "2 people have no wage entered for October 2026");
  const entries = [l.imran, l.abdul].map((p) => ({ engagement_id: p.engagement, amount_minor: 2_000_000 }));
  saveRun(f.db, { from_on: "2026-10-01", to_on: "2026-10-31", entries, provenance: BY });
  assert.ok(!open().some((o) => o.includes("no wage")));
  has(open(), "2 people are owed wages, with no payment since October 2026 ended: Abdul, Imran");
  recordWagePayment(f.db, { person_id: l.abdul.person, occurred_on: "2026-11-01", amount_minor: 5000, method: "cash", recorded_by: "test" });
  has(open(), "1 person is owed wages, with no payment since October 2026 ended: Imran");
  // Everything names each month that is missing.
  const all = workbookCheck(f.db, { range: "all" }, NOW).open;
  has(all, "2 people have no wage entered for November 2026");
  assert.ok(!all.some((o) => o.includes("no wage entered for October")));
  f.db.close();
});
test("milk sales and feed purchases with no price are counted separately", () => {
  const f = farm();
  f.db.prepare("UPDATE registry_dispatches SET price_minor=NULL, price_unit_litres=NULL WHERE occurred_on='2026-10-05' AND session='morning' AND destination_id=?").run(f.a);
  const item = feed(f.db, "items", { label: "Wanda", category: "concentrate", archived: false });
  feed(f.db, "purchases", { item_id: item.id, on: "2026-10-04", quantity: null, pricing: "unknown" });
  const c = workbookCheck(f.db, {}, NOW);
  has(c.open, "1 milk sale has no price");
  has(c.open, "1 feed purchase has no price");
  has(workbookCheck(f.db, { range: "all" }, NOW).open, "1 feed purchase has no price");
  assert.ok(!c.noRecord.includes("feed purchases"));
  f.db.close();
});
test("months before feeding began say so once; later gaps are named", () => {
  const f = farm();
  for (const on of [...span("2026-10", 5, 6), ...span("2026-10", 9, 31)]) feedDay(f.db, on);
  feedDay(f.db, "2026-10-08", false);
  const c = workbookCheck(f.db, {}, NOW);
  has(c.open, "1 feeding day has no record: 7 Oct");
  has(c.open, "1 feeding day is marked partial: 8 Oct");
  const sep = workbookCheck(f.db, { month: "2026-09" }, NOW);
  assert.ok(!sep.open.some((o) => o.includes("feeding")));
  assert.deepEqual(sep.noRecord, ["milking", "feeding days", "feed purchases", "crop costs", "health"]);
  assert.deepEqual(c.noRecord, ["milking", "feed purchases", "crop costs", "health"]);
  f.db.close();
});
test("milking sessions with an unanswered animal are counted, not blamed on earlier months", () => {
  const db = cleanHerd();
  addMilkings(db, { lastOn: "2026-10-31", days: 5 });
  const check = (q = {}) => workbookCheck(db, q, NOW);
  assert.ok(!check().open.some((o) => o.includes("milking session")));
  const one = db.prepare("SELECT id FROM registry_milkings WHERE occurred_on='2026-10-30' LIMIT 1").get() as { id: string };
  db.prepare("DELETE FROM registry_milkings WHERE id=?").run(one.id);
  has(check().open, "1 milking session has an animal with no answer");
  assert.equal(check().firstMonth, "2026-10");
  db.close();
});
test("health on record counts as a record, but does not start the farm's months", () => {
  const db = cleanHerd();
  addHealthFixtures(db, "2026-10-20");
  assert.equal(workbookScope(db, {}, NOW).firstMonth, "2026-11");
  milk(db, "2026-10-01", "morning", { [taker(db, "Buyer A", "dodhi", false)]: 5 });
  assert.ok(!workbookCheck(db, { month: "2026-10" }, NOW).noRecord.includes("health"));
  assert.ok(workbookCheck(db, { month: "2026-10" }, NOW).noRecord.includes("milking"));
  db.close();
});
test("approximate dates are text, and belong where they are known to", () => {
  assert.deepEqual(
    [dateCell("2026-10-05", "day"), dateCell("2026-10-01", "month"), dateCell("2026-01-01", "year"), dateCell("2025-01-01", "estimated"), dateCell(null, null)],
    ["2026-10-05", "Oct 2026", "2026", "about 2025", null]);
  const db = freshDb(), a = taker(db, "Buyer A", "dodhi", true, "2026-01-01");
  milk(db, "2026-01-10", "morning", { [a]: 5 });
  const jan = workbookScope(db, { month: "2026-01" }, NOW), all = workbookScope(db, { range: "all" }, NOW);
  assert.deepEqual(
    [inScope(jan, "2026-01-20", "day"), inScope(jan, "2026-01-01", "month"), inScope(jan, "2026-01-01", "year"), inScope(jan, "2026-02-01", "month")],
    [true, true, false, false]);
  assert.deepEqual(
    [leftOut(jan, "2026-01-01", "year"), leftOut(jan, "2026-01-01", "estimated"), leftOut(jan, "2019-01-01", "year"), leftOut(jan, "2026-02-01", "month")],
    [true, true, false, false]);
  assert.deepEqual([inScope(all, "2019-01-01", "year"), leftOut(all, "2026-01-01", "year")], [true, false]);
  db.close();
});
test("GET /workbook/check answers, and refuses a bad month with 400", async () => {
  const db = freshDb(), server = harnessApp(db).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/registry/workbook/check`;
  try {
    const ok = await fetch(base);
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { range: string }).range, "month");
    const bad = await fetch(base + "?month=2026-13");
    assert.equal(bad.status, 400);
    assert.match(((await bad.json()) as { message: string }).message, /Choose a month/);
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
  }
});
