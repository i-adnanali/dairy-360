import assert from "node:assert/strict";
import { test } from "node:test";
import { AS_OF, freshDb, staffedHerd } from "./fixtures";
import { addFeedFixtures } from "./feed-fixtures";
import {
  checkFeed,
  feedList,
  feedOverview,
  feedRemove,
  feedSave,
  type FeedData,
  type FeedRecord,
} from "./feed";
import { cropSales, type SalesSummary, type SaleView } from "./feed-sales";
import { dumpRecordTables } from "./backup";
import type { RegistryError } from "./errors";
import { harnessApp } from "./harness";
import { applyRegistrySchema, REGISTRY_TABLES } from "./schema";
import { farmToday } from "./time";

const by = { source_form: "direct_entry", recorded_by: "tester" };
type Db = ReturnType<typeof freshDb>;

/** One 3-acre crop being cut, a second crop, and short ways to add to them. */
function farm() {
  const db = freshDb();
  const newCrop = (over: FeedData = {}) =>
    feedSave(db, "crops", {
      revision: 0,
      ...by,
      label: "Berseem",
      acreage: 3,
      status: "cutting",
      archived: false,
      ...over,
    });
  const crop = newCrop();
  const otherCrop = newCrop({ label: "Maize" });
  const sale = (over: FeedData = {}) =>
    feedSave(db, "sales", {
      revision: 0,
      ...by,
      crop_id: crop.id,
      buyer: "Buyer A",
      kanals: 5,
      rate_minor: 100000,
      ...over,
    });
  const payment = (sale_id: string, over: FeedData = {}) =>
    feedSave(db, "sale_payments", {
      revision: 0,
      ...by,
      sale_id,
      on: "2026-12-01",
      amount_minor: 300000,
      method: "cash",
      ...over,
    });
  return { db, crop, otherCrop, newCrop, sale, payment };
}
const count = (db: Db, table: string, where = "1") =>
  (
    db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${where}`).get() as {
      n: number;
    }
  ).n;

test("a sale saves without a rate, and the rate can be added later", () => {
  const f = farm();
  const s = f.sale({ rate_minor: null });
  assert.equal(s.rate_minor, null);
  const fixed = feedSave(
    f.db,
    "sales",
    { ...s, ...by, rate_minor: 100000 },
    s.id,
  );
  assert.equal(fixed.rate_minor, 100000);
  assert.equal(fixed.revision, 2);
  f.db.close();
});

test("sale refusals name the field", () => {
  const f = farm();
  for (const [over, field] of [
    [{ buyer: " " }, "buyer"],
    [{ kanals: 0 }, "kanals"],
    [{ kanals: null }, "kanals"],
    [{ rate_minor: 0 }, "rate_minor"],
    [{ rate_minor: 10.5 }, "rate_minor"],
    // Each is a legal number; the amount due is not one that can be held exactly.
    [{ kanals: 1e9, rate_minor: 1e9 }, "rate_minor"],
    [{ agreed_on: "2026-11-15", agreed_precision: "month" }, "occurred_on"],
    [{ agreed_precision: "month" }, "agreed_on"],
  ] as const)
    assert.throws(
      () => f.sale(over),
      (e: RegistryError) => e.field === field,
      JSON.stringify(over),
    );
  assert.throws(() => f.sale({ rate_minor: 0 }), /leave it blank until it is agreed/);
  assert.throws(() => f.sale({ crop_id: "nothing" }), /no longer exists/);
  assert.equal(count(f.db, "registry_feed_sales"), 0);
  f.db.close();
});

test("payment refusals name the field", () => {
  const f = farm();
  const s = f.sale();
  for (const [over, field] of [
    [{ amount_minor: 0 }, "amount_minor"],
    [{ amount_minor: null }, "amount_minor"],
    [{ method: "cheque" }, "method"],
    [{ on: "" }, "on"],
  ] as const)
    assert.throws(
      () => f.payment(s.id, over),
      (e: RegistryError) => e.field === field,
      JSON.stringify(over),
    );
  assert.equal(count(f.db, "registry_feed_sale_payments"), 0);
  f.db.close();
});

test("a sale cannot move to another crop, nor a payment to another sale", () => {
  const f = farm();
  const s = f.sale();
  const other = f.sale({ buyer: "Buyer B" });
  const p = f.payment(s.id);
  assert.throws(
    () => feedSave(f.db, "sales", { ...s, ...by, crop_id: f.otherCrop.id }, s.id),
    /another crop/,
  );
  assert.throws(
    () => feedSave(f.db, "sale_payments", { ...p, ...by, sale_id: other.id }, p.id),
    /another sale/,
  );
  f.db.close();
});

test("a sale with payments refuses removal; after its payments go, it can go too", () => {
  const f = farm();
  const s = f.sale();
  const p = f.payment(s.id);
  assert.throws(
    () => feedRemove(f.db, "sales", s.id, { ...by, revision: 1 }),
    /Remove its payments first/,
  );
  feedRemove(f.db, "sale_payments", p.id, { ...by, revision: 1 });
  feedRemove(f.db, "sales", s.id, { ...by, revision: 1 });
  assert.equal(count(f.db, "registry_feed_sales"), 0);
  assert.equal(
    count(f.db, "registry_feed_revisions", "entity IN ('sales','sale_payments')"),
    4,
  );
  f.db.close();
});

test("sales can be added to a finished or archived crop", () => {
  const f = farm();
  for (const over of [{ status: "finished" }, { archived: true }]) {
    const crop = f.newCrop(over);
    assert.ok(f.sale({ crop_id: crop.id }).id);
  }
  f.db.close();
});

test("the feed check is clean, then reports a sale or payment filed under the wrong record", () => {
  const f = farm();
  const s = f.sale();
  const other = f.sale({ buyer: "Buyer B", rate_minor: null });
  const p = f.payment(s.id);
  assert.deepEqual(checkFeed(f.db), []);
  f.db
    .prepare("UPDATE registry_feed_sales SET crop_id=? WHERE id=?")
    .run(f.otherCrop.id, s.id);
  f.db
    .prepare("UPDATE registry_feed_sale_payments SET sale_id=? WHERE id=?")
    .run(other.id, p.id);
  const found = checkFeed(f.db).map((i) => i.detail);
  assert.deepEqual(found, [
    `sales ${s.id}: relationship disagrees with record.`,
    `sale_payments ${p.id}: relationship disagrees with record.`,
  ]);
  f.db.close();
});

test("a restored backup keeps sales, payments and their revisions", () => {
  const f = farm();
  const s = f.sale();
  f.payment(s.id);
  const restored = freshDb();
  restored.exec(dumpRecordTables(f.db, { source: ":memory:", stamp: "test" }));
  assert.equal(feedList(restored, "sales").length, 1);
  assert.deepEqual(feedList(restored, "sales"), feedList(f.db, "sales"));
  assert.deepEqual(
    feedList(restored, "sale_payments"),
    feedList(f.db, "sale_payments"),
  );
  assert.equal(
    count(restored, "registry_feed_revisions"),
    count(f.db, "registry_feed_revisions"),
  );
  assert.deepEqual(restored.pragma("foreign_key_check"), []);
  restored.close();
  f.db.close();
});

/** The same routes the app serves, over this database. */
async function served(db: Db, run: (http: {
  post: (path: string, body: unknown, key: string) => Promise<Response>;
  get: (path: string) => Promise<Response>;
}) => Promise<void>) {
  const server = harnessApp(db).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/registry/feed/`;
  try {
    await run({
      get: (path) => fetch(base + path),
      post: (path, body, key) =>
        fetch(base + path, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": key },
          body: JSON.stringify(body),
        }),
    });
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

test("over HTTP: future dates refuse, a current approximate month saves, a retry saves once", async () => {
  const f = farm();
  const today = farmToday();
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
  const paid = f.sale();
  const body = { revision: 0, ...by, crop_id: f.crop.id, buyer: "Buyer B", kanals: 3, rate_minor: null };
  const month = { ...body, agreed_on: today.slice(0, 7) + "-01", agreed_precision: "month" };
  await served(f.db, async ({ post }) => {
    const pay = { revision: 0, ...by, sale_id: paid.id, amount_minor: 100, method: "bank" };
    const late = await post("sale_payments", { ...pay, on: tomorrow }, "k1");
    assert.equal(late.status, 400);
    assert.equal(((await late.json()) as { error: string }).error, "date_in_future");
    const ahead = await post("sales", { ...body, agreed_on: tomorrow, agreed_precision: "day" }, "k2");
    assert.equal(ahead.status, 400);
    assert.equal(((await ahead.json()) as { error: string }).error, "date_in_future");
    const saved = await post("sales", month, "k3");
    assert.equal(saved.status, 200);
    const first = (await saved.json()) as FeedRecord;
    assert.deepEqual(await (await post("sales", month, "k3")).json(), first);
  });
  assert.equal(feedList(f.db, "sales").length, 2);
  f.db.close();
});

test("migration 17 adds two empty tables to a full version-16 database and changes nothing else", () => {
  const { db } = staffedHerd(AS_OF);
  addFeedFixtures(db, AS_OF);
  db.exec("DROP TABLE registry_feed_sale_payments; DROP TABLE registry_feed_sales");
  db.pragma("user_version = 16");
  const older = REGISTRY_TABLES.filter((t) => !t.startsWith("registry_feed_sale"));
  const state = () => ({
    schema: db
      .prepare("SELECT name, sql FROM sqlite_master WHERE tbl_name NOT LIKE 'registry_feed_sale%' ORDER BY name")
      .all(),
    rows: older.map((t) => db.prepare(`SELECT * FROM ${t}`).all()),
  });
  const before = state();
  assert.deepEqual(applyRegistrySchema(db), { from: 16, to: 17, applied: 1 });
  assert.deepEqual(state(), before);
  assert.equal(count(db, "registry_feed_sales"), 0);
  assert.equal(count(db, "registry_feed_sale_payments"), 0);
  db.close();
});

/** What the crop page is told about `f.crop`, from everything saved so far. */
const totals = (f: ReturnType<typeof farm>, crop: FeedRecord = f.crop, expenses = 250000) =>
  cropSales(crop, feedList(f.db, "sales"), feedList(f.db, "sale_payments"), expenses);

test("due, paid, owed and what is left after crop costs", () => {
  const f = farm();
  const a = f.sale();
  const b = f.sale({ buyer: "Buyer B", kanals: 3 });
  f.payment(a.id, { amount_minor: 100000 });
  f.payment(a.id, { amount_minor: 200000, on: "2026-12-20" });
  f.payment(b.id);
  const { sales, summary } = totals(f);
  assert.deepEqual(summary, {
    sales: 2,
    unrated: 0,
    kanals_sold: 8,
    kanals_total: 24,
    kanals_kept: 16,
    kanals_over: 0,
    due_minor: 800000,
    paid_minor: 600000,
    owed_minor: 200000,
    credit_minor: 0,
    expense_minor: 250000,
    net_minor: 550000,
  });
  const viewA = sales.find((s) => s.id === a.id)!;
  assert.deepEqual([viewA.due_minor, viewA.paid_minor, viewA.balance_minor], [500000, 300000, 200000]);
  assert.deepEqual(viewA.payments.map((p) => p.on), ["2026-12-20", "2026-12-01"], "newest payment first");
  assert.equal(sales.find((s) => s.id === b.id)!.balance_minor, 0);
  f.db.close();
});

test("one buyer's credit never reduces what another owes", () => {
  const f = farm();
  f.payment(f.sale().id);
  f.payment(f.sale({ buyer: "Buyer B", kanals: 3 }).id, { amount_minor: 400000 });
  const { summary } = totals(f);
  assert.equal(summary.owed_minor, 200000);
  assert.equal(summary.credit_minor, 100000);
  f.db.close();
});

test("without a rate, money counts as received but never as due or credit; the rate brings it into the balance", () => {
  const f = farm();
  const s = f.sale({ rate_minor: null });
  f.payment(s.id);
  const before = totals(f);
  assert.deepEqual(
    [before.sales[0].due_minor, before.sales[0].paid_minor, before.sales[0].balance_minor],
    [null, 300000, null],
  );
  const t = before.summary;
  assert.deepEqual(
    [t.unrated, t.due_minor, t.paid_minor, t.owed_minor, t.credit_minor, t.net_minor],
    [1, 0, 300000, 0, 0, null],
  );
  assert.equal(t.kanals_sold, 5, "the land is sold whether or not the rate is agreed");
  feedSave(f.db, "sales", { ...s, ...by, rate_minor: 100000 }, s.id);
  assert.equal(totals(f).sales[0].balance_minor, 200000);
  f.db.close();
});

test("part kanals stay readable, and unknown acreage invents nothing", () => {
  const f = farm();
  f.sale({ kanals: 0.1 });
  f.sale({ kanals: 0.2 });
  assert.equal(totals(f).summary.kanals_sold, 0.3);
  assert.equal(totals(f).summary.kanals_kept, 23.7);
  const unknown = totals(f, { ...f.crop, acreage: null }).summary;
  assert.deepEqual([unknown.kanals_total, unknown.kanals_kept, unknown.kanals_over], [null, null, 0]);
  f.db.close();
});

test("overselling keeps none and says by how much", () => {
  const f = farm();
  f.sale({ kanals: 26 });
  const { summary } = totals(f);
  assert.deepEqual([summary.kanals_kept, summary.kanals_over], [0, 2]);
  f.db.close();
});

test("the crop page and Overview carry the same summary; another crop has none of it", async () => {
  const f = farm();
  f.payment(f.sale().id);
  feedSave(f.db, "expenses", {
    revision: 0, ...by, crop_id: f.crop.id, on: "2026-12-01", category: "seed", amount_minor: 250000,
  });
  await served(f.db, async ({ get }) => {
    const read = async (id: string) =>
      (await (await get("crops/" + id)).json()) as { sales: SaleView[]; sales_summary: SalesSummary };
    const detail = await read(f.crop.id), other = await read(f.otherCrop.id);
    assert.equal(detail.sales[0].payments.length, 1);
    assert.equal(detail.sales_summary.net_minor, 250000);
    assert.deepEqual([other.sales, other.sales_summary.sales, other.sales_summary.net_minor], [[], 0, null]);
    const overview = feedOverview(f.db, "2026-12-01", "2026-12-02").crops as unknown as {
      id: string; sales_summary: SalesSummary;
    }[];
    assert.deepEqual(overview.find((c) => c.id === f.crop.id)!.sales_summary, detail.sales_summary);
    assert.equal(overview.find((c) => c.id === f.otherCrop.id)!.sales_summary.sales, 0);
  });
  f.db.close();
});
