import assert from "node:assert/strict";
import test from "node:test";
import { analytics } from "./analytics";
import { addLabour, freshDb } from "./fixtures";
import { statement } from "./ledger";
import { saveRun } from "./payroll";
import type { Db } from "./schema";
import { recordWagePayment } from "./wages";
import { milkSheets } from "./workbook-milk";
import { workbookCheck, workbookScope } from "./workbook-scope";
import { BY, NOW, farm, feed, milk, pay, read, taker } from "./workbook-fixtures";

function book(db: Db, q: Record<string, unknown> = {}, now = NOW) {
  const check = workbookCheck(db, q, now);
  const sheets = milkSheets(db, workbookScope(db, q, now), check, now);
  const sheet = (name: string) => read(sheets.find((s) => s.name === name)!);
  return { check, sheets, sheet, summary: (item: string) => sheet("Summary").where(item)[0]?.Figure, note: (item: string) => sheet("Summary").where(item)[0]?.Note };
}

test("seven tabs in order, with their headings", () => {
  const f = farm(), b = book(f.db);
  assert.deepEqual(b.sheets.map((s) => s.name), ["Summary", "Months", "Milk by day", "Milk entries", "Buyers", "Wages", "Payments"]);
  assert.deepEqual(b.sheet("Months").headings, ["Month", "Milk out", "Sold", "Not sold", "Litres a day", "Sales", "Average price", "Feed", "Wages", "Crop costs", "Milk answers missing", "Note"]);
  assert.deepEqual(b.sheet("Milk by day").headings, ["Date", "Buyer A", "House", "Total", "Sold", "Sales", "Answers missing"]);
  assert.deepEqual(b.sheet("Milk entries").headings, ["Date", "Session", "Taker", "Kind", "Answer", "Litres", "Price", "Per litres", "Amount", "Reason", "Estimate", "Note", "Handed over by", "Source", "Entered on"]);
  assert.deepEqual(b.sheet("Buyers").headings, ["Month", "Name", "Kind", "Litres", "Owed at start", "Sold", "Received", "Owed at end"]);
  assert.deepEqual(b.sheet("Wages").headings, ["Month", "Name", "Owed at start", "Earned", "Paid", "Owed at end"]);
  assert.deepEqual(b.sheet("Payments").headings, ["Date", "Direction", "Name", "For", "Method", "Amount", "Reference", "Note"]);
  assert.deepEqual(b.sheet("Summary").rows.map((r) => r[0]).slice(0, 17), [
    "Month", "Made on", "Milk out", "Sold", "Not sold", "Litres a day", "Sales", "Average price a litre", "Owed by buyers at start",
    "Received from buyers", "Owed by buyers at end", "Feed bought", "Wages earned", "Crop costs", "Total costs", "Estimated entries", "Still open",
  ]);
  for (const s of b.sheets) for (const r of s.rows) assert.equal(r.length, s.columns.length, s.name);
  f.db.close();
});
test("the October figures agree with Analytics and the statement", () => {
  const f = farm(), b = book(f.db);
  const a = analytics(f.db, { view: "month", on: "2026-10-15" }, NOW).milkOut.period;
  assert.equal(a.salesMinor, 6_510_000); // 372 L at Rs 175
  assert.equal(b.summary("Sales"), a.salesMinor);
  assert.equal(b.summary("Milk out"), 496);
  assert.equal(b.summary("Litres a day"), 16);
  assert.equal(b.summary("Average price a litre"), 17_500);
  assert.equal(b.sheet("Milk entries").sum("Amount"), a.salesMinor);
  assert.equal(b.sheet("Milk by day").sum("Total"), 496);
  assert.equal(b.sheet("Milk by day").sum("Sales"), a.salesMinor);
  assert.equal(b.sheet("Buyers").where("Buyer A")[0]["Owed at end"], statement(f.db, f.a)!.balance_minor);
  assert.deepEqual([b.summary("Month"), b.summary("Made on")], ["October 2026", "3 Nov 2026, 15:00"]);
  f.db.close();
});
test("October's payment is September's money: opening, received and closing", () => {
  const f = farm(), b = book(f.db), buyers = b.sheet("Buyers");
  assert.deepEqual(buyers.where("Buyer A")[0], {
    Month: "2026-10", Name: "Buyer A", Kind: "Dodhi", Litres: 372, "Owed at start": 4_200_000, Sold: 6_510_000, Received: 4_200_000, "Owed at end": 6_510_000,
  });
  assert.deepEqual(buyers.where("House")[0], {
    Month: "2026-10", Name: "House", Kind: "Home", Litres: 124, "Owed at start": "not billed", Sold: null, Received: null, "Owed at end": "not billed",
  });
  assert.deepEqual([b.summary("Owed by buyers at start"), b.summary("Received from buyers"), b.summary("Owed by buyers at end")], [4_200_000, 4_200_000, 6_510_000]);
  f.db.close();
});
test("a quiet month still shows who owes", () => {
  const f = farm(), rows = book(f.db, { month: "2026-11" }).sheet("Buyers").rows;
  assert.deepEqual(rows, [["2026-11", "Buyer A", "Dodhi", null, 6_510_000, 0, 0, 6_510_000]]);
  f.db.close();
});
test("a credit never reduces what others owe", () => {
  const f = farm(), b2 = taker(f.db, "Buyer B", "dodhi", false);
  pay(f.db, b2, "2026-10-20", 100_000);
  const b = book(f.db);
  assert.equal(b.summary("Owed by buyers at end"), 6_510_000);
  assert.equal(b.summary("Buyers in credit at end"), 100_000);
  assert.equal(b.sheet("Buyers").where("Buyer B")[0]["Owed at end"], -100_000);
  assert.match(b.sheet("Buyers").notes, /A minus means paid in advance\./);
  assert.match(String(book(f.db, { month: "2026-11" }).note("Owed by buyers at start")), /Rs 1,000 paid in advance/);
  f.db.close();
});
test("milk with no price leaves Sales blank and is counted on Buyers", () => {
  const f = farm();
  f.db.prepare("UPDATE registry_dispatches SET price_minor=NULL, price_unit_litres=NULL WHERE occurred_on='2026-10-05' AND session='morning' AND destination_id=?").run(f.a);
  const b = book(f.db);
  assert.equal(b.summary("Sales"), null);
  assert.match(String(b.note("Sales")), /1 milk sale has no price/);
  assert.match(b.sheet("Buyers").notes, /1 milk sale has no price and counts as Rs 0 here/);
  assert.equal(b.sheet("Milk entries").where("2026-10-05", "morning", "Buyer A")[0].Amount, null);
  assert.deepEqual(b.sheet("Months").col("Sales"), [4_200_000, null]);
  f.db.close();
});
test("Milk by day tells none from not entered", () => {
  const f = farm(), free = taker(f.db, "Free", "other", false);
  for (const s of ["morning", "evening"] as const) milk(f.db, "2026-10-10", s, { [f.a]: { reason: "free milk day" }, [f.house]: 2, [free]: 1.5 });
  f.db.prepare("DELETE FROM registry_dispatches WHERE occurred_on='2026-10-11'").run();
  const b = book(f.db), days = b.sheet("Milk by day");
  assert.deepEqual(days.where("2026-10-10")[0], { Date: "2026-10-10", "Buyer A": 0, House: 4, Free: 3, Total: 7, Sold: 0, Sales: 0, "Answers missing": 0 });
  assert.deepEqual(days.where("2026-10-11")[0], { Date: "2026-10-11", "Buyer A": null, House: null, Free: null, Total: null, Sold: null, Sales: null, "Answers missing": 4 });
  assert.match(days.notes, /0 means they took none\. An empty cell means nothing was entered\./);
  assert.deepEqual(b.sheet("Summary").where("Unusual day").map((r) => [r.Figure, r.Note]), [
    ["2026-10-10", "Buyer A took none: free milk day"], ["2026-10-10", "Free took 3 L"]]);
  assert.equal(b.sheet("Milk entries").where("2026-10-10", "morning", "Buyer A")[0].Litres, 0);
  assert.match(String(b.note("Milk out")), /4 answers missing/);
  f.db.close();
});
test("a note on a regular buyer's milk is on Summary, unless it repeats from day to day", () => {
  const f = farm();
  for (const s of ["morning", "evening"] as const) {
    milk(f.db, "2026-10-10", s, { [f.a]: { litres: 3, note: "Share of the free day still to be added" }, [f.house]: { litres: 2, note: "Fixed daily amount" } });
    milk(f.db, "2026-10-11", s, { [f.a]: 6, [f.house]: { litres: 2, note: "Fixed daily amount" } });
  }
  milk(f.db, "2026-10-12", "morning", { [f.a]: { reason: "free milk day", note: "60 L to be added when he tells us" }, [f.house]: 2 });
  assert.deepEqual(book(f.db).sheet("Summary").where("Unusual day").map((r) => [r.Figure, r.Note]), [
    ["2026-10-10", "Buyer A: Share of the free day still to be added"],
    ["2026-10-12", "Buyer A took none: free milk day"],
    ["2026-10-12", "Buyer A: 60 L to be added when he tells us"]]);
  f.db.close();
});
test("two takers with the same name keep their own columns", () => {
  const f = farm(), one = taker(f.db, "Ali", "household", false), two = taker(f.db, "Ali", "household", false);
  milk(f.db, "2026-10-10", "morning", { [f.a]: 6, [f.house]: 2, [one]: 1, [two]: 3 });
  const t = book(f.db).sheets.find((s) => s.name === "Milk by day")!;
  assert.deepEqual(t.columns.map((c) => c.heading), ["Date", "Buyer A", "Ali", "Ali", "House", "Total", "Sold", "Sales", "Answers missing"]);
  assert.deepEqual([...t.rows[9].slice(2, 4)].sort(), [1, 3]);
  f.db.close();
});
test("an entry's price is as agreed, and an estimate is marked from its note", () => {
  const f = farm();
  milk(f.db, "2026-10-10", "morning", { [f.a]: 6, [f.house]: { litres: 2, note: "Estimate, not measured" } });
  const b = book(f.db), e = b.sheet("Milk entries");
  const sold = e.where("2026-10-10", "morning", "Buyer A")[0], home = e.where("2026-10-10", "morning", "House")[0];
  assert.deepEqual([sold.Price, sold["Per litres"], sold.Litres, sold.Amount, sold.Answer, sold.Estimate, sold.Source], [700_000, 40, 6, 105_000, "taken", null, "Direct entry"]);
  assert.deepEqual([home.Price, home.Amount, home.Estimate, home.Note], [null, null, "yes", "Estimate, not measured"]);
  assert.equal(b.summary("Estimated entries"), 1);
  f.db.close();
});
test("Months runs from the first month to the chosen one, past twelve months", () => {
  const db = freshDb(), a = taker(db, "Buyer A", "dodhi", false, "2025-09-01");
  for (const m of ["2025-09", "2026-10", "2026-11"]) milk(db, `${m}-01`, "morning", { [a]: 4 });
  const months = book(db).sheet("Months");
  assert.equal(months.rows.length, 14);
  assert.deepEqual([months.col("Month")[0], months.col("Month").at(-1)], ["2025-09", "2026-10"]);
  assert.deepEqual([months.col("Milk out")[0], months.col("Milk out")[1]], [4, null]);
  db.close();
});
test("the current month is marked so far, and stops at today", () => {
  const f = farm();
  milk(f.db, "2026-11-03", "morning", { [f.a]: 6, [f.house]: 2 });
  const b = book(f.db, { month: "2026-11" });
  assert.equal(b.summary("Month"), "November 2026, so far");
  assert.match(String(b.sheet("Months").col("Note").at(-1)), /so far/);
  assert.equal(b.sheet("Months").col("Note")[0], null);
  assert.deepEqual(b.sheet("Milk by day").col("Date"), ["2026-11-01", "2026-11-02", "2026-11-03"]);
  // This evening is not late, so today counts no missing answer.
  assert.deepEqual(b.sheet("Milk by day").col("Answers missing"), [4, 4, 0]);
  f.db.close();
});
test("everything gives a row per buyer and month, and costs are the months added up", () => {
  const f = farm(), l = addLabour(f.db, { startedOn: "2026-09-01" });
  for (const [from_on, to_on] of [["2026-09-01", "2026-09-30"], ["2026-10-01", "2026-10-31"]])
    saveRun(f.db, { from_on, to_on, provenance: BY, entries: [{ engagement_id: l.imran.engagement, amount_minor: 2_500_000 }, { engagement_id: l.abdul.engagement, amount_minor: 2_000_000 }] });
  const item = feed(f.db, "items", { label: "Wanda", category: "concentrate", archived: false });
  feed(f.db, "purchases", { item_id: item.id, on: "2026-09-04", quantity: null, unit: "bag", pricing: "total", goods_minor: 500_000 });
  const b = book(f.db, { range: "all" });
  assert.deepEqual(b.sheet("Buyers").where("Buyer A").map((r) => [r.Month, r["Owed at start"], r["Owed at end"]]),
    [["2026-09", 0, 4_200_000], ["2026-10", 4_200_000, 6_510_000], ["2026-11", 6_510_000, 6_510_000]]);
  assert.deepEqual([b.summary("Wages earned"), b.summary("Feed bought"), b.summary("Crop costs"), b.summary("Total costs")], [9_000_000, 500_000, null, 9_500_000]);
  assert.equal(b.summary("Owed by buyers at start"), 0);
  assert.deepEqual(b.sheet("Months").col("Wages"), [4_500_000, 4_500_000, null]);
  assert.equal(b.summary("Sales"), 4_200_000 + 6_510_000);
  assert.match(b.sheet("Wages").notes, /2 people have no wage entered for November 2026/);
  f.db.close();
});
test("an advance shows as a minus on Wages, and both kinds of payment are listed", () => {
  const f = farm(), l = addLabour(f.db, { startedOn: "2026-10-01" });
  recordWagePayment(f.db, { person_id: l.imran.person, occurred_on: "2026-10-15", amount_minor: 300_000, method: "cash", recorded_by: "test" });
  pay(f.db, f.a, "2026-10-20", -5_000, "adjustment");
  const b = book(f.db);
  assert.deepEqual(b.sheet("Wages").rows, [["2026-10", "Imran", 0, 0, 300_000, -300_000]]);
  assert.deepEqual(b.sheet("Payments").rows, [
    ["2026-10-01", "Received from", "Buyer A", "milk", "cash", 4_200_000, null, null],
    ["2026-10-15", "Paid to", "Imran", "wages", "cash", 300_000, null, null],
    ["2026-10-20", "Received from", "Buyer A", "milk", "adjustment", -5_000, null, "agreed"],
  ]);
  assert.equal(b.summary("Received from buyers"), 4_195_000);
  assert.match(String(b.note("Received from buyers")), /adjustments of -Rs 50/);
  f.db.close();
});
test("Summary repeats the dialog's open items and what has no record", () => {
  const f = farm();
  addLabour(f.db, { startedOn: "2026-10-01" });
  const b = book(f.db), s = b.sheet("Summary");
  assert.ok(b.check.open.length >= 2);
  assert.deepEqual(s.where("Still open").map((r) => r.Figure), b.check.open);
  assert.deepEqual(s.where("No record of").map((r) => r.Figure), b.check.noRecord);
  f.db.close();
  const paid = farm();
  pay(paid.db, paid.a, "2026-11-01", 6_510_000);
  assert.equal(book(paid.db).summary("Still open"), "Nothing is missing that the app can see.");
  paid.db.close();
});
test("an empty farm gives empty tables, not zeros", () => {
  const db = freshDb(), b = book(db);
  for (const name of ["Months", "Milk entries", "Buyers", "Wages", "Payments"]) assert.deepEqual(b.sheet(name).rows, [], name);
  assert.deepEqual([b.summary("Milk out"), b.summary("Sales"), b.summary("Total costs")], [null, null, null]);
  db.close();
});
