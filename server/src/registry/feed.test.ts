import assert from "node:assert/strict";
import { test } from "node:test";
import { freshDb, staffedHerd, AS_OF } from "./fixtures";
import {
  checkFeed,
  feedDaily,
  feedFirstDay,
  feedingReport,
  feedGet,
  feedList,
  feedSave,
  feedRemove,
  feedOverview,
  feedRecipients,
  feedStanding,
  type FeedData,
} from "./feed";
import { addFeedFixtures } from "./feed-fixtures";
import { dumpRecordTables } from "./backup";
import { harnessApp } from "./harness";
import { applyRegistrySchema, MIGRATIONS } from "./schema";
import Database from "better-sqlite3";
const by = { source_form: "direct_entry", recorded_by: "tester" };
function fixture() {
  const { db } = staffedHerd(AS_OF);
  return { db, ...addFeedFixtures(db, AS_OF) };
}
function count(db: ReturnType<typeof freshDb>, table: string) {
  return (db.prepare("SELECT COUNT(*) n FROM " + table).get() as { n: number })
    .n;
}
test("migration 8 preserves every existing populated table without seed", () => {
  const { db } = staffedHerd(AS_OF);
  const before = db.prepare("SELECT * FROM registry_animals").all();
  assert.deepEqual(applyRegistrySchema(db).applied, 0);
  assert.deepEqual(db.prepare("SELECT * FROM registry_animals").all(), before);
  assert.equal(count(db, "registry_feed_daily"), 0);
  db.close();
});
test("unknown crop dates, measured rate, known trolley total and unknown costs survive reads", () => {
  const f = fixture();
  assert.equal(f.crop.sowing_on, null);
  assert.equal(f.crop.status, "cutting");
  assert.equal(f.measured.goods_minor, 2000000);
  assert.equal(f.measured.total_minor, 2010000);
  assert.equal(f.purchase.quantity, null);
  assert.equal(f.purchase.unit, "trolley");
  const o = feedOverview(f.db, AS_OF, AS_OF);
  assert.equal(o.unknown_costs, 1);
  assert.equal(o.mixed_days, 1);
  assert.equal(o.recorded, 1);
  assert.equal(o.quantities.find((q) => q.unit === "trolley")?.unmeasured, 1);
  f.db.close();
});
test("rate incompatibility, nonpositive quantities, invalid dates, blank account and missing provenance refuse", () => {
  const f = fixture();
  for (const body of [
    { ...f.measured, unit: "bag" },
    { ...f.measured, quantity: 0 },
    { ...f.measured, quantity: Infinity },
    { ...f.measured, on: "2026-02-30" },
    { ...f.measured, recorded_by: "" },
  ])
    assert.throws(() => feedSave(f.db, "purchases", body, f.measured.id));
  assert.throws(() =>
    feedSave(f.db, "daily", {
      revision: 0,
      ...by,
      on: "2026-08-01",
      lines: [],
    }),
  );
  f.db.close();
});
test("unrecorded, partial and none-given are distinct", () => {
  const db = freshDb();
  assert.equal(feedStanding(db, AS_OF).state, "unrecorded");
  const p = feedSave(db, "daily", {
    revision: 0,
    ...by,
    on: AS_OF,
    fresh_status: "unknown",
    additional_status: "unknown",
    assessment: "unknown",
    lines: [],
  });
  assert.equal(p.completeness, "partial");
  const c = feedSave(
    db,
    "daily",
    {
      ...p,
      ...by,
      fresh_status: "none",
      additional_status: "none",
      assessment: "not_applicable",
    },
    p.id,
  );
  assert.equal(c.completeness, "complete");
  assert.equal(feedDaily(db, AS_OF)?.fresh_status, "none");
  db.close();
});
test("snapshots, sources, preparation and targeted purpose survive reload and correction", () => {
  const f = fixture();
  const d = feedDaily(f.db, AS_OF)!;
  const lines = d.lines as FeedData[];
  assert.deepEqual(
    lines[1].animal_ids as string[],
    feedRecipients(f.db, AS_OF).milking.map((a) => a.id),
  );
  assert.equal(lines[2].preparation, "water_mixed");
  assert.equal(lines[2].quantity, null);
  assert.equal(lines[3].purpose, "Operator-stated addition for this animal");
  const before = JSON.stringify(lines[1].animal_ids);
  f.db.prepare("DELETE FROM registry_lactations").run();
  const corrected = feedSave(
    f.db,
    "daily",
    { ...d, notes: "Corrected note", ...by },
    d.id,
  );
  assert.equal(
    JSON.stringify((corrected.lines as FeedData[])[1].animal_ids),
    before,
  );
  assert.equal(corrected.revision, 2);
  f.db.close();
});
test("stale revisions and occupied dates refuse without replacing either account", () => {
  const f = fixture();
  const d = f.daily;
  feedSave(f.db, "daily", { ...d, notes: "first tab", ...by }, d.id);
  assert.throws(
    () => feedSave(f.db, "daily", { ...d, notes: "stale tab", ...by }, d.id),
    /another tab/,
  );
  assert.equal(feedDaily(f.db, AS_OF)?.notes, "first tab");
  const latest = feedDaily(f.db, AS_OF)!;
  assert.throws(
    () => feedSave(f.db, "daily", { ...latest, on: "2026-08-31", ...by }, d.id),
    /already exists/,
  );
  f.db.close();
});
test("bad child insert rolls back header, lines and revision together", () => {
  const f = fixture();
  const d = f.daily;
  const before = count(f.db, "registry_feed_revisions");
  f.db.exec(
    "CREATE TRIGGER fail_feed_child BEFORE INSERT ON registry_feed_sources BEGIN SELECT RAISE(ABORT,'injected child failure'); END;",
  );
  assert.throws(
    () =>
      feedSave(f.db, "daily", { ...d, notes: "must roll back", ...by }, d.id),
    /injected child failure/,
  );
  assert.deepEqual(feedDaily(f.db, AS_OF), d);
  assert.equal(count(f.db, "registry_feed_revisions"), before);
  f.db.close();
});
test("linked purchase removal refuses, summary removal leaves a recoverable audit", () => {
  const f = fixture();
  assert.throws(
    () => feedRemove(f.db, "purchases", f.purchase.id, { revision: 1, ...by }),
    /linked/,
  );
  feedRemove(f.db, "daily", f.daily.id, { revision: 1, ...by });
  assert.equal(feedDaily(f.db, AS_OF), null);
  const r = f.db
    .prepare(
      "SELECT before_json FROM registry_feed_revisions WHERE entity_id=? AND operation='remove'",
    )
    .get(f.daily.id) as { before_json: string };
  assert.deepEqual(JSON.parse(r.before_json), f.daily);
  feedRemove(f.db, "purchases", f.purchase.id, { revision: 1, ...by });
  assert.throws(
    () => f.db.prepare("DELETE FROM registry_feed_revisions").run(),
    /append-only/,
  );
  f.db.close();
});
test("archived identities remain readable in historical accounts", () => {
  const f = fixture();
  feedSave(f.db, "items", { ...f.fodder, archived: true, ...by }, f.fodder.id);
  feedSave(
    f.db,
    "crops",
    { ...f.crop, status: "finished", archived: true, ...by },
    f.crop.id,
  );
  assert.equal(feedDaily(f.db, AS_OF)?.id, f.daily.id);
  assert.equal(feedGet(f.db, "crops", f.crop.id).cutting_end_on, null);
  f.db.close();
});
test("source mismatch, crop on concentrate and duplicate recipients refuse", () => {
  const f = fixture();
  const original = f.daily.lines as FeedData[];
  for (const line of [
    { ...original[1], sources: [{ kind: "crop", ref_id: f.crop.id }] },
    { ...original[1], sources: [{ kind: "purchase", ref_id: f.purchase.id }] },
    { ...original[1], animal_ids: ["BD-0001", "BD-0001"] },
  ])
    assert.throws(() =>
      feedSave(
        f.db,
        "daily",
        { ...f.daily, lines: [original[0], line], ...by },
        f.daily.id,
      ),
    );
  f.db.close();
});
test("backup SQL restores feed state, relational references and all revisions", () => {
  const f = fixture();
  const sql = dumpRecordTables(f.db, { source: ":memory:", stamp: "test" });
  const restored = freshDb();
  restored.exec(sql);
  assert.deepEqual(feedDaily(restored, AS_OF), f.daily);
  for (const table of ["lines", "sources", "recipients", "revisions"])
    assert.equal(
      count(restored, "registry_feed_" + table),
      count(f.db, "registry_feed_" + table),
    );
  assert.deepEqual(restored.pragma("foreign_key_check"), []);
  restored.close();
  f.db.close();
});
test("HTTP writes enforce provenance, durable replay, changed-key refusal and route scoping", async () => {
  const db = freshDb();
  let server = harnessApp(db).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  let port = (server.address() as { port: number }).port;
  const body = {
    revision: 0,
    ...by,
    label: "Khall",
    category: "concentrate",
    archived: false,
  };
  const post = (path: string, b: unknown, key?: string) =>
    fetch(`http://127.0.0.1:${port}/api/registry/feed/${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: JSON.stringify(b),
    });
  try {
    assert.equal((await post("items", body)).status, 400);
    assert.equal(
      (await post("items", { ...body, recorded_by: null }, "bad")).status,
      400,
    );
    const a = await (await post("items", body, "key")).json();
    assert.deepEqual(await (await post("items", body, "key")).json(), a);
    assert.equal(
      (await post("items", { ...body, label: "different" }, "key")).status,
      409,
    );
    await new Promise<void>((r) => server.close(() => r()));
    server = harnessApp(db).listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", r));
    port = (server.address() as { port: number }).port;
    assert.deepEqual(await (await post("items", body, "key")).json(), a);
    assert.equal(count(db, "registry_feed_items"), 1);
    assert.equal(count(db, "registry_feed_revisions"), 1);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    db.close();
  }
});

test("feed integrity detects relational drift without flagging unknown quantities or missing days", () => {
  const f = fixture();
  assert.deepEqual(checkFeed(f.db), []);
  f.db
    .prepare("DELETE FROM registry_feed_recipients WHERE line_id=?")
    .run((f.daily.lines as FeedData[])[1].id);
  assert.ok(
    checkFeed(f.db).some((v) =>
      v.detail.includes("recipient snapshot differs"),
    ),
  );
  f.db.close();
});
/** Give a current database the events table it had at schema version 7, rows kept. */
function rewindEventsTableToVersion7(db: ReturnType<typeof freshDb>): void {
  const rows = db.prepare("SELECT * FROM registry_animal_events").all() as Record<string, unknown>[];
  const scratch = new Database(":memory:");
  scratch.pragma("foreign_keys = OFF");
  for (let i = 0; i < 7; i++) MIGRATIONS[i].up(scratch);
  const ddl = scratch
    .prepare("SELECT sql FROM sqlite_master WHERE tbl_name = 'registry_animal_events' AND sql IS NOT NULL ORDER BY type = 'table' DESC")
    .all() as { sql: string }[];
  scratch.close();
  db.pragma("foreign_keys = OFF");
  db.exec("DROP TABLE registry_animal_events");
  for (const d of ddl) db.exec(d.sql);
  const insert = db.prepare(
    `INSERT INTO registry_animal_events
       (id, animal_id, type, occurred_on, occurred_time, date_precision, payload,
        source_form, source_ref, observed_by, recorded_by, recorded_at, supersedes_id,
        override_check, override_reason)
     VALUES
       (@id, @animal_id, @type, @occurred_on, @occurred_time, @date_precision, @payload,
        @source_form, @source_ref, @observed_by, @recorded_by, @recorded_at, @supersedes_id,
        @override_check, @override_reason)`,
  );
  for (const r of rows) {
    const checks = JSON.parse(r.override_checks as string) as string[];
    assert.ok(checks.length <= 1, `event ${String(r.id)} has ${checks.length} override names; version 7 held at most one`);
    insert.run({ ...r, override_check: checks[0] ?? null });
  }
  db.pragma("foreign_keys = ON");
}

test("v7 upgrade adds feed while preserving populated milk, animal and payroll records", () => {
  const f = staffedHerd(AS_OF);
  const tables = [
    "registry_animals",
    "registry_milkings",
    "registry_wage_periods",
    "registry_wage_payments",
  ];
  const before = tables.map((t) => f.db.prepare("SELECT * FROM " + t).all());
  for (const t of [
    "recipients",
    "sources",
    "lines",
    "daily",
    "expenses",
    "purchases",
    // Migration 17's two, before the crops they point at.
    "sale_payments",
    "sales",
    "crops",
    "items",
    "revisions",
    "requests",
  ])
    f.db.exec("DROP TABLE registry_feed_" + t);
  f.db.exec('DROP TABLE registry_moon_announcements'); // migration 19
  // Remove later health schema too: this fixture simulates a genuine v7 database.
  for (const t of ['attachment_links','revisions','requests','attachments','records'])
    f.db.exec('DROP TABLE registry_health_' + t);
  // The fixture is current, so the events table is at its newest shape; migrations
  // 10 to 12 rebuild it from the shape before them. Put it back to the version-7
  // shape (migration 12 reads override_check, which only an older table has).
  rewindEventsTableToVersion7(f.db);
  // Migration 15 adds this column; 14 rebuilds the benefits table by itself.
  f.db.exec('ALTER TABLE registry_pay_terms DROP COLUMN cash_except_month');
  // And migration 16 this one.
  f.db.exec('ALTER TABLE registry_destinations DROP COLUMN standing_session');
  f.db.pragma("user_version = 7");
  const result = applyRegistrySchema(f.db);
  assert.equal(result.applied, 12);
  assert.equal(result.to, 19);
  assert.deepEqual(
    tables.map((t) => f.db.prepare("SELECT * FROM " + t).all()),
    before,
  );
  assert.equal(count(f.db, "registry_feed_items"), 0);
  f.db.close();
});
test("unlinked purchased sources count honestly; linked purchases cannot change item or move past feeding", () => {
  const f = fixture();
  assert.throws(
    () =>
      feedSave(
        f.db,
        "purchases",
        { ...f.purchase, item_id: f.wanda.id },
        f.purchase.id,
      ),
    /linked/,
  );
  assert.throws(
    () =>
      feedSave(
        f.db,
        "purchases",
        { ...f.purchase, on: "2026-09-02" },
        f.purchase.id,
      ),
    /after a linked/,
  );
  const lines = structuredClone(f.daily.lines as FeedData[]);
  lines[0].sources = [{ kind: "purchased", ref_id: null }];
  feedSave(f.db, "daily", { ...f.daily, lines }, f.daily.id);
  assert.equal(feedOverview(f.db, AS_OF, AS_OF).purchased_days, 1);
  assert.deepEqual(checkFeed(f.db), []);
  f.db.close();
});

test("migration 18 lets an older file record purchased stock, and keeps every source", () => {
  // Some files were created from an early draft of migration 8 whose source kinds
  // had no 'purchased'. Every feeding with that source then failed to save.
  const f = fixture();
  const shape = () =>
    f.db
      .prepare(
        "SELECT type, name, sql FROM sqlite_master WHERE tbl_name='registry_feed_sources' ORDER BY name",
      )
      .all() as { type: string; name: string; sql: string | null }[];
  const names = shape().map((o) => o.name);
  const rows = () =>
    f.db.prepare("SELECT * FROM registry_feed_sources ORDER BY id").all();
  const before = rows();
  assert.ok(before.length > 0, "the fixture has sources to keep");
  f.db.exec(`
    CREATE TABLE draft (id TEXT PRIMARY KEY, line_id TEXT NOT NULL REFERENCES registry_feed_lines(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('crop','purchase','other','unknown')), crop_id TEXT REFERENCES registry_feed_crops(id), purchase_id TEXT REFERENCES registry_feed_purchases(id), CHECK((kind='crop' AND crop_id IS NOT NULL AND purchase_id IS NULL) OR (kind='purchase' AND purchase_id IS NOT NULL AND crop_id IS NULL) OR (kind IN ('other','unknown') AND crop_id IS NULL AND purchase_id IS NULL)));
    INSERT INTO draft SELECT * FROM registry_feed_sources;
    DROP TABLE registry_feed_sources;
    ALTER TABLE draft RENAME TO registry_feed_sources;
    CREATE INDEX registry_feed_sources_crop ON registry_feed_sources(crop_id);
    CREATE INDEX registry_feed_sources_purchase ON registry_feed_sources(purchase_id);
  `);
  f.db.exec("DROP TABLE registry_moon_announcements"); // migration 19
  f.db.pragma("user_version = 17");
  const lines = structuredClone(f.daily.lines as FeedData[]);
  lines[0].sources = [{ kind: "purchased", ref_id: null }];
  const save = () =>
    feedSave(f.db, "daily", { ...f.daily, lines }, f.daily.id);
  assert.throws(save, /CHECK constraint failed/, "the older file refuses it");

  assert.equal(applyRegistrySchema(f.db).applied, 2);

  assert.deepEqual(rows(), before);
  assert.deepEqual(shape().map((o) => o.name), names, "same indexes");
  assert.equal(f.db.pragma("foreign_keys", { simple: true }), 1);
  save();
  assert.deepEqual(checkFeed(f.db), []);
  // The rest of the rule still holds: purchased stock names no record.
  const line = f.db.prepare("SELECT id FROM registry_feed_lines").get() as { id: string };
  const crop = f.db.prepare("SELECT id FROM registry_feed_crops").get() as { id: string };
  assert.throws(
    () =>
      f.db
        .prepare("INSERT INTO registry_feed_sources VALUES ('x',?,'purchased',?,NULL)")
        .run(line.id, crop.id),
    /CHECK constraint failed/,
  );
  f.db.close();
});

/** One day of the farm's usual feeding: own berseem, and khal out of bought stock. */
function usualDay() {
  const db = freshDb();
  const save = (entity: Parameters<typeof feedSave>[1], b: FeedData) =>
    feedSave(db, entity, { revision: 0, ...by, ...b });
  const berseem = save("items", { label: "Berseem", category: "fresh_fodder", archived: false });
  const khal = save("items", { label: "Khal", category: "concentrate", archived: false });
  const crop = save("crops", { label: "Berseem 2026-27", status: "cutting", archived: false });
  const line = (item_id: string, sources: FeedData[], over: FeedData = {}) => ({
    item_id, sources, quantity: null, unit: null, preparation: "unknown",
    recipients: "unspecified", animal_ids: [], ...over,
  });
  const day = (on: string, over: FeedData = {}) =>
    save("daily", {
      on, fresh_status: "given", additional_status: "given", assessment: "enough",
      lines: [
        line(berseem.id, [{ kind: "crop", ref_id: crop.id }]),
        line(khal.id, [{ kind: "purchased", ref_id: null }]),
      ],
      ...over,
    });
  return { db, save, berseem, khal, crop, line, day };
}

test("fresh-fodder supply counts fresh fodder only: bought khal is not bought-in fodder", () => {
  const f = usualDay();
  f.day("2026-08-01");
  const o = feedOverview(f.db, "2026-08-01", "2026-08-01");
  assert.deepEqual([o.own_days, o.purchased_days, o.mixed_days], [1, 0, 0]);
  f.day("2026-08-02", {
    lines: [
      f.line(f.berseem.id, [{ kind: "purchased", ref_id: null }]),
      f.line(f.khal.id, [{ kind: "purchased", ref_id: null }]),
    ],
  });
  const both = feedOverview(f.db, "2026-08-01", "2026-08-02");
  assert.deepEqual([both.own_days, both.purchased_days, both.mixed_days], [1, 1, 0]);
  f.db.close();
});

test("the overview says what each feed bought cost, what is unpriced and when it last came", () => {
  const f = usualDay();
  const buy = (on: string, over: FeedData) =>
    f.save("purchases", { item_id: f.khal.id, pricing: "total", quantity: 40, unit: "kg", on, ...over });
  // Entered out of order: the latest is by delivery, not by when it was typed.
  buy("2026-08-20", { goods_minor: 490000, quantity: 30, transport_minor: 10000 });
  buy("2026-08-05", { goods_minor: 450000 });
  buy("2026-08-10", { pricing: "unknown", quantity: null });
  buy("2026-09-02", { goods_minor: 999900 });
  const o = feedOverview(f.db, "2026-08-01", "2026-08-31", "2026-12-29");
  assert.deepEqual(o.quantities, [{
    item_id: f.khal.id, unit: "kg", quantity: 70, unmeasured: 1,
    cost_minor: 950000, unknown_costs: 1,
    latest: { on: "2026-08-20", on_precision: null, quantity: 30 },
  }]);
  assert.equal(o.quantities.reduce((n, q) => n + q.cost_minor, 0), o.purchase_cost_minor);
  f.db.close();
});

test("the overview tells a crop's costs in these dates from all it has cost", () => {
  const f = usualDay();
  const spend = (on: string, amount_minor: number) =>
    f.save("expenses", { crop_id: f.crop.id, on, category: "seed", amount_minor });
  spend("2026-07-10", 300000);
  spend("2026-08-10", 50000);
  const crop = (from: string, to: string) =>
    feedOverview(f.db, from, to).crops[0] as unknown as { expense_minor: number; expense_in_range_minor: number };
  const august = crop("2026-08-01", "2026-08-31"), september = crop("2026-09-01", "2026-09-30");
  assert.deepEqual([august.expense_in_range_minor, august.expense_minor], [50000, 350000]);
  assert.deepEqual([september.expense_in_range_minor, september.expense_minor], [0, 350000]);
  f.db.close();
});

test("the overview starts at the first feed record of any kind, so earlier costs are counted", () => {
  const f = usualDay();
  const to = "2026-08-31";
  assert.equal(feedFirstDay(f.db, to), to);
  f.day("2026-08-20");
  assert.equal(feedFirstDay(f.db, to), "2026-08-20");
  f.save("purchases", { item_id: f.khal.id, on: "2026-08-05", pricing: "total", goods_minor: 4200000 });
  assert.equal(feedFirstDay(f.db, to), "2026-08-05");
  f.save("expenses", { crop_id: f.crop.id, on: "2026-06-10", category: "seed", amount_minor: 900000 });
  assert.equal(feedFirstDay(f.db, to), "2026-06-10");
  // Nothing after the end of the range can start it.
  assert.equal(feedFirstDay(f.db, "2026-06-01"), "2026-06-01");
  // One wrong year must not make the overview refuse to open.
  f.save("expenses", { crop_id: f.crop.id, on: "2006-06-10", category: "seed", amount_minor: 100 });
  assert.doesNotThrow(() => feedOverview(f.db, feedFirstDay(f.db, to), to));
  f.db.close();
});

test("the overview route uses that first day", async () => {
  const f = usualDay();
  f.day("2026-08-20");
  f.save("expenses", { crop_id: f.crop.id, on: "2026-06-10", category: "seed", amount_minor: 900000 });
  const server = harnessApp(f.db).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  try {
    const port = (server.address() as { port: number }).port;
    const o = await (await fetch(`http://127.0.0.1:${port}/api/registry/feed/overview?to=2026-08-31`)).json();
    assert.equal(o.from, "2026-06-10");
    assert.equal(o.expense_cost_minor, 900000);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    f.db.close();
  }
});

test("refusals speak plainly and never print a stored field name", () => {
  const f = usualDay();
  const says = (run: () => unknown): string => {
    let message = "";
    assert.throws(run, (e: Error) => ((message = e.message), true));
    assert.doesNotMatch(message, /[a-z]_[a-z]|\bpaisa\b|YYYY|inferred|infer\b/, message);
    return message;
  };
  const purchase = { item_id: f.khal.id, on: "2026-08-01", pricing: "unknown" };
  assert.equal(says(() => f.save("items", { category: "other", archived: false })), "Enter the name.");
  assert.equal(says(() => f.save("items", { label: "Wanda", archived: false })), "Choose the category.");
  assert.equal(says(() => f.save("purchases", { ...purchase, item_id: "" })), "Choose the feed item.");
  assert.match(says(() => f.save("purchases", { ...purchase, on: "" })), /^Enter the delivery date/);
  assert.match(says(() => f.save("purchases", { ...purchase, quantity: 5 })), /^Enter the unit/);
  assert.match(says(() => f.save("purchases", { ...purchase, quantity: -5, unit: "kg" })), /quantity.*above zero/i);
  assert.equal(says(() => f.save("purchases", { ...purchase, pricing: "total" })), "Enter the goods total.");
  const rate = { ...purchase, pricing: "rate", quantity: 400, unit: "kg", basis_quantity: 40, basis_unit: "kg", basis_price_minor: 1 };
  assert.match(says(() => f.save("purchases", { ...rate, quantity: null })), /enter the quantity/i);
  assert.match(says(() => f.save("purchases", { ...rate, basis_unit: "maund" })), /same unit/);
  says(() => f.save("purchases", { ...rate, basis_quantity: null }));
  says(() => f.save("purchases", { ...rate, basis_price_minor: null }));
  assert.equal(says(() => f.save("expenses", { crop_id: f.crop.id, on: "2026-08-01", category: "seed" })), "Enter the amount.");
  assert.equal(says(() => f.save("sales", { crop_id: f.crop.id, kanals: 2 })), "Enter the buyer.");
  assert.match(says(() => feedGet(f.db, "sale_payments", "gone")), /^This payment no longer exists/);
  assert.match(says(() => feedOverview(f.db, "2026-08-02", "2026-08-01")), /end date/);
  f.db.close();
});

test("a refused feed line says which line", () => {
  const f = usualDay();
  const ok = f.line(f.berseem.id, [{ kind: "crop", ref_id: f.crop.id }]);
  const second = (over: FeedData) => () =>
    f.day("2026-08-01", { lines: [ok, { ...f.line(f.khal.id, [{ kind: "purchased", ref_id: null }]), ...over }] });
  assert.throws(second({ sources: [] }), /Error: Feed line 2: choose where it came from/);
  assert.throws(second({ item_id: "" }), /Error: Feed line 2: choose the feed item/);
  assert.throws(second({ quantity: 5 }), /Error: Feed line 2: enter the unit/);
  assert.throws(() => f.day("2026-08-01", { lines: [] }), /Fresh fodder is marked as given, but no fresh fodder is listed/);
  assert.throws(
    () => f.day("2026-08-01", { additional_status: "none" }),
    /Other feed is listed, but additional feed is not marked as given/,
  );
  f.db.close();
});

test("a purchase whose day is forgotten is held to its month, and an exact one is stored as before", () => {
  const f = usualDay();
  const buy = (over: FeedData) => f.save("purchases", { item_id: f.khal.id, pricing: "unknown", ...over });
  const month = buy({ on: "2026-08-01", on_precision: "month" });
  assert.deepEqual([month.on, month.on_precision], ["2026-08-01", "month"]);
  for (const over of [{}, { on_precision: null }, { on_precision: "day" }])
    assert.equal("on_precision" in buy({ on: "2026-08-14", ...over }), false);
  // Learning the day later corrects it.
  const known = feedSave(f.db, "purchases", { ...month, ...by, on: "2026-08-01", on_precision: null }, month.id);
  assert.equal("on_precision" in known, false);
  assert.deepEqual(checkFeed(f.db), []);
  f.db.close();
});

test("a month-only purchase refuses a day it does not know, a bare year and no date, in plain words", () => {
  const f = usualDay();
  const refused = (over: FeedData, message: RegExp) =>
    assert.throws(() => f.save("purchases", { item_id: f.khal.id, pricing: "unknown", ...over }),
      (e: Error & { field?: string }) => (assert.match(e.message, message), assert.equal(e.field, "on"), true));
  refused({ on: "2026-08-14", on_precision: "month" }, /month/);
  refused({ on: "2026-01-01", on_precision: "year" }, /month/);
  refused({ on: "", on_precision: "month" }, /delivery date.*month/);
  refused({ on: "" }, /delivery date.*month/);
  f.db.close();
});

test("a month-only purchase can feed any day of its month, never a day before it", () => {
  const f = usualDay();
  const p = f.save("purchases", { item_id: f.khal.id, pricing: "unknown", on: "2026-08-01", on_precision: "month" });
  const from = [f.line(f.khal.id, [{ kind: "purchase", ref_id: p.id }])];
  assert.doesNotThrow(() => f.day("2026-08-03", { fresh_status: "none", assessment: "not_applicable", lines: from }));
  assert.throws(() => f.day("2026-07-31", { fresh_status: "none", assessment: "not_applicable", lines: from }), /delivered after/);
  f.db.close();
});

test("the overview counts a month-only purchase only where its whole month is in range", () => {
  const f = usualDay();
  f.save("purchases", { item_id: f.khal.id, pricing: "total", goods_minor: 500000, quantity: 10, unit: "bag", on: "2026-08-01", on_precision: "month" });
  const counted = (from: string, to: string, today = "2026-12-29") => {
    const o = feedOverview(f.db, from, to, today);
    return [o.purchase_cost_minor, o.quantities.length, o.month_only_left_out];
  };
  assert.deepEqual(counted("2026-08-01", "2026-08-31"), [500000, 1, 0]);
  assert.deepEqual(counted("2026-07-15", "2026-12-29"), [500000, 1, 0]);
  // Part of the month: it may have come on either side, so neither side claims it.
  assert.deepEqual(counted("2026-08-10", "2026-08-31"), [0, 0, 1]);
  assert.deepEqual(counted("2026-08-01", "2026-08-15"), [0, 0, 1]);
  assert.deepEqual(counted("2026-09-01", "2026-09-30"), [0, 0, 0]);
  // This month is whole up to today: nothing can have been delivered later.
  assert.deepEqual(counted("2026-08-01", "2026-08-15", "2026-08-15"), [500000, 1, 0]);
  assert.equal(feedFirstDay(f.db, "2026-08-31"), "2026-08-01");
  f.db.close();
});

test("a purchase counted in sacks is stored in kg, with the sacks and the weight of each kept as said", () => {
  const f = usualDay();
  const p = f.save("purchases", {
    item_id: f.khal.id, on: "2026-08-14", sacks: 2, sack_kg: 40, pricing: "rate", basis_price_minor: 490000, transport_minor: 20000,
  });
  assert.deepEqual(
    [p.sacks, p.sack_kg, p.quantity, p.unit, p.basis_quantity, p.basis_unit, p.goods_minor, p.total_minor],
    [2, 40, 80, "kg", 40, "kg", 980000, 1000000],
  );
  // A weight that is not exact in binary still gives a whole number of grams and the price agreed.
  const odd = f.save("purchases", {
    item_id: f.khal.id, on: "2026-08-15", sacks: 3, sack_kg: 33.3, pricing: "rate", basis_price_minor: 250000,
  });
  assert.deepEqual([odd.quantity, odd.goods_minor], [99.9, 750000]);
  // The kilograms follow the sacks: a correction cannot leave the two disagreeing.
  const more = feedSave(f.db, "purchases", { ...p, ...by, sacks: 3 }, p.id);
  assert.deepEqual([more.quantity, more.goods_minor], [120, 1470000]);
  assert.deepEqual(checkFeed(f.db), []);
  f.db.close();
});

test("sacks with a known total or an unknown cost keep that answer", () => {
  const f = usualDay();
  const buy = (over: FeedData) => f.save("purchases", { item_id: f.khal.id, on: "2026-08-14", sacks: 2, sack_kg: 30, ...over });
  const total = buy({ pricing: "total", goods_minor: 560000 });
  assert.deepEqual([total.quantity, total.basis_price_minor, total.total_minor], [60, null, 560000]);
  assert.equal(buy({ pricing: "unknown" }).total_minor, null);
  assert.deepEqual(checkFeed(f.db), []);
  f.db.close();
});

test("sacks and their weight are both needed, and a purchase without sacks is stored as before", () => {
  const f = usualDay();
  const buy = (over: FeedData) => f.save("purchases", { item_id: f.khal.id, on: "2026-08-14", pricing: "unknown", ...over });
  const refused = (over: FeedData, field: string, message: RegExp) =>
    assert.throws(() => buy(over), (e: Error & { field?: string }) => (assert.match(e.message, message), assert.equal(e.field, field), true));
  refused({ sacks: 2 }, "sack_kg", /Enter the weight of one sack/);
  refused({ sack_kg: 40 }, "sacks", /Enter the number of sacks/);
  refused({ sacks: 0, sack_kg: 40 }, "sacks", /number of sacks must be a number above zero/);
  for (const over of [{}, { sacks: null, sack_kg: null }]) {
    const p = buy({ quantity: 80, unit: "kg", ...over });
    assert.equal("sacks" in p || "sack_kg" in p, false);
  }
  f.db.close();
});

test("a feed item can hold the weight of its sack, and one without it is stored as before", () => {
  const f = usualDay();
  const khal = feedSave(f.db, "items", { ...f.khal, ...by, sack_kg: 40 }, f.khal.id);
  assert.equal(khal.sack_kg, 40);
  // Clearing it leaves the item as if it never had one.
  assert.equal("sack_kg" in feedSave(f.db, "items", { ...khal, ...by, sack_kg: null }, khal.id), false);
  assert.throws(() => f.save("items", { label: "Chokar", category: "concentrate", archived: false, sack_kg: -1 }), /weight of one sack must be a number above zero/);
  assert.deepEqual(checkFeed(f.db), []);
  f.db.close();
});

test("a past day with no feeding record is named, from the first one recorded to the last finished day", () => {
  const f = usualDay();
  for (const on of ["2026-08-03", "2026-08-05", "2026-08-08"]) f.day(on);
  // Buying feed earlier does not make the days before the first feeding record late.
  f.save("purchases", { item_id: f.khal.id, on: "2026-07-01", pricing: "unknown" });
  const before = count(f.db, "registry_feed_revisions");
  assert.deepEqual(feedingReport(f.db, "2026-08-07"), {
    first_on: "2026-08-03", through: "2026-08-07", missing: 3, unrecorded: ["2026-08-07", "2026-08-06", "2026-08-04"],
  });
  assert.equal(count(f.db, "registry_feed_revisions"), before);
  f.db.close();
});

test("a day whose feeding was partly recorded is not missing; a removed one is", () => {
  const f = usualDay();
  f.day("2026-08-01");
  const partial = f.day("2026-08-02", { fresh_status: "unknown", additional_status: "unknown", assessment: "unknown", lines: [] });
  assert.equal(partial.completeness, "partial");
  const gone = f.day("2026-08-03");
  assert.equal(feedingReport(f.db, "2026-08-03").missing, 0);
  feedRemove(f.db, "daily", gone.id, { revision: gone.revision, ...by });
  assert.deepEqual(feedingReport(f.db, "2026-08-03").unrecorded, ["2026-08-03"]);
  f.db.close();
});

test("nothing is owed before feeding was ever recorded, and a long gap is counted but not listed whole", () => {
  const f = usualDay();
  assert.deepEqual(feedingReport(f.db, "2026-08-07"), { first_on: null, through: "2026-08-07", missing: 0, unrecorded: [] });
  f.day("2026-08-01");
  assert.equal(feedingReport(f.db, "2026-07-31").missing, 0);
  const long = feedingReport(f.db, "2026-08-31");
  assert.deepEqual([long.missing, long.unrecorded.length, long.unrecorded[0]], [30, 14, "2026-08-31"]);
  f.db.close();
});

test("the check carries the feeding days that are missing", async () => {
  const f = usualDay();
  f.day("2026-08-03");
  const server = harnessApp(f.db).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  try {
    const port = (server.address() as { port: number }).port;
    const v = await (await fetch(`http://127.0.0.1:${port}/api/registry/verification?as_of=2026-08-05`)).json();
    assert.deepEqual(v.feeding?.unrecorded, ["2026-08-05", "2026-08-04"]);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    f.db.close();
  }
});
