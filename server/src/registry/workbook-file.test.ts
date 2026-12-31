import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { inflateRawSync } from "node:zlib";
import readXlsxFile from "read-excel-file/node";
import { harnessApp } from "./harness";
import type { Db } from "./schema";
import { workbookFile } from "./workbook-file";
import { farm, milk } from "./workbook-fixtures";
import { column, type Cell, type ColumnKind, type SheetTable } from "./workbook-milk";

const TABS = ["Summary", "Months", "Milk by day", "Milk entries", "Buyers", "Wages", "Payments", "Feed and crops", "Feeding days", "Herd", "Herd events", "Milking", "Health"];
const KINDS: ColumnKind[] = ["date", "month", "money", "litres", "number", "text"];
const table = (rows: Cell[][], notes: string[] = [], name = "Test"): SheetTable => ({ name, notes, columns: KINDS.map((k) => column(k, k)), rows });
const back = async (...sheets: SheetTable[]) => (await readXlsxFile(await workbookFile(sheets))).map((s) => s.data as unknown[][]);

/** One file inside the workbook, which is a zip: its layout is not in what the reader returns. */
function part(file: Buffer, name: string): string {
  for (let at = file.indexOf("PK\x01\x02"); at >= 0; at = file.indexOf("PK\x01\x02", at + 4)) {
    const length = file.readUInt16LE(at + 28);
    if (file.toString("utf8", at + 46, at + 46 + length) !== name) continue;
    const local = file.readUInt32LE(at + 42), start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    const body = file.subarray(start, start + file.readUInt32LE(at + 20));
    return (file.readUInt16LE(at + 10) ? inflateRawSync(body) : body).toString("utf8");
  }
  throw new Error(`${name} is not in the workbook`);
}

test("values survive the trip", async () => {
  const [rows] = await back(table([
    ["2026-10-01", "2026-10", 6_510_000, 7.25, 40, "Buyer A"],
    ["Oct 2026", "2026-12", 17_745, 0, 2.5, null],
    [null, null, null, null, null, "majj · in milk"],
    [null, null, -5_000, null, null, null],
  ]));
  assert.deepEqual(rows[0], KINDS);
  assert.deepEqual(rows[1], [new Date("2026-10-01T00:00:00.000Z"), new Date("2026-10-01T00:00:00.000Z"), 65_100, 7.25, 40, "Buyer A"]);
  assert.deepEqual(rows[2], ["Oct 2026", new Date("2026-12-01T00:00:00.000Z"), 177.45, 0, 2.5, null]);
  assert.deepEqual(rows[3], [null, null, null, null, null, "majj · in milk"]);
  assert.equal(rows[4][2], -50);
});
test("a cell can carry its own kind", async () => {
  const [rows] = await back(table([[{ value: "Sales", kind: "text" }, null, { value: "not billed", kind: "text" }, null, null, { value: 12_345, kind: "money" }]]));
  assert.deepEqual(rows[1], ["Sales", null, "not billed", null, null, 123.45]);
});
test("text starting with = stays text, and a stray control character cannot break the file", async () => {
  const t = table([[null, null, null, null, null, "=1+1"], [null, null, null, null, null, "a\u0001b\u000bc <&> \"d\"\nnext"]]);
  const [rows] = await back(t);
  assert.equal(rows[1][5], "=1+1");
  assert.equal(rows[2][5], "abc <&> \"d\"\nnext");
  assert.ok(!part(await workbookFile([t]), "xl/worksheets/sheet1.xml").includes("<f>"));
});
test("a text too long for one Excel cell is cut, and says so, instead of stopping the download", async () => {
  const [rows] = await back(table([[null, null, null, null, null, "x".repeat(40_000)], [null, null, null, null, null, "y".repeat(32_767)]]));
  assert.equal(String(rows[1][5]).length, 32_767);
  assert.match(String(rows[1][5]), /x… \(cut: too long for Excel\)$/);
  assert.equal(rows[2][5], "y".repeat(32_767));
});
test("an empty table says Nothing recorded under its headings", async () => {
  const [rows] = await back(table([]));
  assert.equal(rows[0][5], "text");
  assert.equal(rows[1][0], "Nothing recorded");
});
test("notes sit above the headings, with a blank row between, all frozen, landscape", async () => {
  const t = table([["2026-10-01", null, null, null, null, null]], ["First.", "Second."]);
  const [rows] = await back(t);
  assert.deepEqual(rows.slice(0, 5).map((r) => r[0]), ["First.", "Second.", null, "date", new Date("2026-10-01T00:00:00.000Z")]);
  const xml = part(await workbookFile([t]), "xl/worksheets/sheet1.xml");
  assert.match(xml, /ySplit="4"/);
  assert.match(xml, /orientation="landscape"/);
});

async function serve<T>(db: Db, use: (base: string) => Promise<T>) {
  const server = harnessApp(db).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  try {
    return await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/registry`);
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
  }
}
test("GET /workbook sends a named Excel file that opens", async () => {
  const f = farm();
  milk(f.db, "2026-10-10", "morning", { [f.a]: 6, [f.house]: { litres: 2, note: "=HYPERLINK(1)" } });
  await serve(f.db, async (base) => {
    const res = await fetch(`${base}/workbook?month=2026-10`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    assert.equal(res.headers.get("content-disposition"), 'attachment; filename="dairy-360-2026-10.xlsx"');
    assert.equal(res.headers.get("cache-control"), "no-store");
    const sheets = await readXlsxFile(Buffer.from(await res.arrayBuffer()));
    assert.deepEqual(sheets.map((s) => s.sheet), TABS);
    const summary = new Map(sheets[0].data.map((r) => [r[0], r[1]]));
    assert.equal(summary.get("Sales"), 65_100);
    assert.deepEqual(sheets[2].data[3][0], new Date("2026-10-01T00:00:00.000Z"));
  });
});
test("a bad month is a 400 in words, not a file", async () => {
  await serve(farm().db, async (base) => {
    const res = await fetch(`${base}/workbook?month=2026-08`);
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { message: string }).message, /no records before September 2026/);
  });
});
