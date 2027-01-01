import assert from "node:assert/strict";
import test from "node:test";
import { analytics } from "./analytics";
import { freshDb } from "./fixtures";
import { balances } from "./ledger";
import type { Db } from "./schema";
import { milkSheets } from "./workbook-milk";
import { workbookCheck, workbookScope } from "./workbook-scope";
import { NOW, farm, milk, pay, read, taker } from "./workbook-fixtures";

const money = (db: Db, q: Record<string, unknown> = {}, now = NOW) => analytics(db, { view: "month", on: "2026-10-10", ...q }, now).money;
const row = (m: ReturnType<typeof money>["months"][number]) => [m.month, m.owedStartMinor, m.soldMinor, m.receivedMinor, m.owedEndMinor];

test("each month carries what was owed, adds what was sold and takes off what was received", () => {
  const f = farm();
  assert.deepEqual(money(f.db).months.map(row), [
    // Nothing is recorded before September, so nobody can say what was owed when it began.
    ["2026-09", null, 4_200_000, null, 4_200_000],
    ["2026-10", 4_200_000, 6_510_000, 4_200_000, 6_510_000],
    // A quiet month still shows who owes; no sale and no payment is not Rs 0.
    ["2026-11", 6_510_000, null, null, 6_510_000],
  ]);
  assert.deepEqual(money(f.db).months.map((m) => m.inProgress), [false, false, true]);
  f.db.close();
});

test("what is owed agrees with the workbook and the Buyers page", () => {
  const f = farm(), b = taker(f.db, "Buyer B", "dodhi", false);
  milk(f.db, "2026-10-12", "morning", { [f.a]: 6, [f.house]: 2, [b]: 20 });
  pay(f.db, b, "2026-10-20", 1_000_000);
  const months = money(f.db).months, october = months.find((m) => m.month === "2026-10")!;
  const q = { month: "2026-10" };
  const summary = read(milkSheets(f.db, workbookScope(f.db, q, NOW), workbookCheck(f.db, q, NOW), NOW).find((s) => s.name === "Summary")!);
  const figure = (item: string) => summary.where(item)[0].Figure;
  assert.deepEqual(
    [october.owedStartMinor, october.receivedMinor, october.owedEndMinor, october.advanceEndMinor],
    [figure("Owed by buyers at start"), figure("Received from buyers"), figure("Owed by buyers at end"), figure("Buyers in credit at end")],
  );
  assert.equal(months.at(-1)!.owedEndMinor, balances(f.db).reduce((n, x) => n + Math.max(0, x.balance_minor), 0));
  f.db.close();
});

test("one buyer's advance never reduces what another owes", () => {
  const f = farm(), b = taker(f.db, "Buyer B", "dodhi", false);
  pay(f.db, b, "2026-10-20", 100_000);
  const [, october, november] = money(f.db).months;
  assert.deepEqual([october.advanceStartMinor, october.receivedMinor, october.owedEndMinor, october.advanceEndMinor], [0, 4_300_000, 6_510_000, 100_000]);
  assert.deepEqual([november.owedStartMinor, november.advanceStartMinor], [6_510_000, 100_000]);
  f.db.close();
});

test("an adjustment is not money received, and is named beside it", () => {
  const f = farm();
  pay(f.db, f.a, "2026-10-15", -500_000, "adjustment");
  const october = money(f.db).months[1];
  assert.deepEqual([october.receivedMinor, october.adjustedMinor, october.owedEndMinor], [4_200_000, -500_000, 7_010_000]);
  // An opening balance alone is a record: its month is listed, with no money in it.
  const db = freshDb(), a = taker(db, "Buyer A", "dodhi");
  pay(db, a, "2026-10-01", -500_000, "adjustment");
  assert.deepEqual(money(db).months.map(row), [["2026-10", null, null, null, 500_000], ["2026-11", 500_000, null, null, 500_000]]);
  f.db.close();
  db.close();
});

test("money has no session, and does not move with the chosen period", () => {
  const f = farm(), all = money(f.db);
  assert.equal(all.months.length, 3);
  assert.deepEqual(money(f.db, { session: "morning" }), all);
  assert.deepEqual(money(f.db, { view: "day", on: "2026-09-04" }), all);
  f.db.close();
});

test("a sale with no price is counted, and leaves its month partial", () => {
  const f = farm();
  f.db.prepare("UPDATE registry_dispatches SET price_minor=NULL, price_unit_litres=NULL WHERE occurred_on='2026-10-05' AND session='morning' AND destination_id=?").run(f.a);
  const m = money(f.db);
  assert.equal(m.unpriced, 1);
  assert.deepEqual(m.months.map((x) => x.unpriced), [0, 1, 0]);
  assert.equal(m.months[1].soldMinor, 6_510_000 - 6 * 17_500);
  f.db.close();
});

test("a buyer with no answer leaves the month's sales partial", () => {
  const f = farm();
  f.db.prepare("DELETE FROM registry_dispatches WHERE occurred_on='2026-10-05' AND session='morning' AND destination_id=?").run(f.a);
  // Both sessions count, also beside one session's milk.
  assert.equal(money(f.db, { session: "evening" }).months[1].missing, 1);
  f.db.close();
});

test("twelve months at most; what came before is in the first one's start", () => {
  const f = farm();
  const m = money(f.db, {}, new Date("2027-10-03T10:00:00Z")).months;
  assert.equal(m.length, 12);
  assert.deepEqual(row(m[0]), ["2026-11", 6_510_000, null, null, 6_510_000]);
  f.db.close();
});

test("with no sale and no payment there are no months", () => {
  const db = freshDb();
  taker(db, "House", "home");
  assert.deepEqual(money(db), { months: [], unpriced: 0 });
  db.close();
});
