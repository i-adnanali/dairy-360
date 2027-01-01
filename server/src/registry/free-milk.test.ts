// The free milk day: once an Islamic month nobody is charged. It falls ten days
// after the evening the new moon is announced, which nobody can know ahead, so the
// date is an estimate until the owner says which evening it was.

import assert from 'node:assert';
import Database from 'better-sqlite3';
import { test } from 'node:test';

import { addDestination } from './destinations';
import { dispatchSheet, saveDispatchSession } from './dispatch';
import { isRegistryError } from './errors';
import { clearMoon, freeMilkDay, freeMilkReminder, saveMoon } from './free-milk';
import { dayBoard } from './overview';
import { MIGRATIONS, applyRegistrySchema, runMigrations } from './schema';

const PROV = { source_form: 'direct_entry' as const, recorded_by: 'tester' };

function farm(buyers = true) {
  const db = new Database(':memory:');
  applyRegistrySchema(db);
  const buyer = buyers
    ? addDestination(db, { name: 'Buyer', kind: 'household', standing: true, started_on: '2026-01-01', recorded_by: 'tester' })
    : null;
  return { db, buyer };
}
const announced = (db: Database.Database, on: string) => saveMoon(db, { announced_on: on, ...PROV });
const code = (fn: () => unknown): string => {
  try { fn(); } catch (e) { if (isRegistryError(e)) return e.code; throw e; }
  throw new assert.AssertionError({ message: 'expected a RegistryError, nothing was thrown' });
};

// First days of the month as Pakistan announced them; the announcement is the evening before.
const FIRST_DAYS = ['2026-01-21', '2026-02-19', '2026-05-18', '2026-08-15', '2026-10-13', '2026-11-12', '2026-12-11'];
const plus = (on: string, n: number) => new Date(Date.parse(on) + n * 864e5).toISOString().slice(0, 10);

test('the estimate is within a day of the announced months, and usually exact', () => {
  const { db } = farm();
  const off = FIRST_DAYS.map((first) => {
    const free = plus(first, 9);
    const day = freeMilkDay(db, plus(free, -8));
    assert.equal(day.confirmed, false);
    return (Date.parse(day.on) - Date.parse(free)) / 864e5;
  });
  assert.ok(off.every((n) => Math.abs(n) <= 1), String(off));
  assert.ok(off.filter((n) => n === 0).length >= 6, String(off));
});

test('the announced evening fixes the day, ten days on', () => {
  const { db } = farm();
  for (const first of FIRST_DAYS) {
    const evening = plus(first, -1);
    announced(db, evening);
    assert.deepEqual(
      { on: freeMilkDay(db, evening).on, confirmed: freeMilkDay(db, evening).confirmed },
      { on: plus(evening, 10), confirmed: true },
    );
  }
});

test('after a known month only two evenings are possible, 29 or 30 days on', () => {
  const { db } = farm();
  assert.deepEqual(freeMilkDay(db, '2027-01-05').evenings, ['2027-01-08', '2027-01-09', '2027-01-10']);
  announced(db, '2026-12-10');
  const day = freeMilkDay(db, '2027-01-05');
  assert.deepEqual(day.evenings, ['2027-01-08', '2027-01-09']);
  assert.deepEqual([day.on, day.confirmed], ['2027-01-19', false]);
});

test('on the free day itself it is still that day, and the next day it is the next month', () => {
  const { db } = farm();
  announced(db, '2026-12-10');
  assert.equal(freeMilkDay(db, '2026-12-20').on, '2026-12-20');
  assert.equal(freeMilkDay(db, '2026-12-21').on, '2027-01-19');
});

test('choosing another evening replaces the first, and it can be taken back', () => {
  const { db } = farm();
  announced(db, '2027-01-08');
  assert.equal(freeMilkDay(db, '2027-01-09').on, '2027-01-18');
  announced(db, '2027-01-09');
  assert.equal(freeMilkDay(db, '2027-01-09').on, '2027-01-19');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM registry_moon_announcements').get() as { n: number }).n, 1);
  clearMoon(db, '2027-01-09');
  assert.equal(freeMilkDay(db, '2027-01-09').confirmed, false);
});

test('refuses an evening that is no new month, and a date that is not one', () => {
  const { db } = farm();
  assert.equal(code(() => announced(db, '2026-12-20')), 'invalid_payload');
  assert.equal(code(() => announced(db, '10 Dec')), 'invalid_payload');
  assert.equal(code(() => announced(db, '2026-02-30')), 'invalid_payload');
});

test('the reminder starts three days before the moon can be announced', () => {
  const { db } = farm();
  announced(db, '2026-12-10');
  assert.equal(dayBoard(db, '2027-01-04').free_milk, null);
  assert.equal(dayBoard(db, '2027-01-05').free_milk?.on, '2027-01-19');
  assert.equal(dayBoard(db, '2027-01-19').free_milk?.on, '2027-01-19');
});

test('the reminder goes once that day is recorded, not when half of it is', () => {
  const { db, buyer } = farm();
  announced(db, '2026-12-10');
  const save = (session: 'morning' | 'evening') =>
    saveDispatchSession(db, { occurred_on: '2026-12-20', session, entries: [{ destination_id: buyer!.id, status: 'none' }], provenance: PROV });
  save('morning');
  assert.equal(dayBoard(db, '2026-12-20').free_milk?.on, '2026-12-20');
  save('evening');
  assert.equal(dayBoard(db, '2026-12-20').free_milk, null);
});

test('a farm with nobody taking milk is not reminded', () => {
  const { db } = farm(false);
  assert.equal(dayBoard(db, '2026-12-20').free_milk, null);
  assert.equal(freeMilkReminder(db, '2026-12-20', []), null);
});

test('the milk sheet knows whether its day is the free one, and how surely', () => {
  const { db } = farm();
  const at = (on: string) => dispatchSheet(db, { occurred_on: on, session: 'morning' }).free_milk;
  assert.deepEqual([at('2026-12-19'), at('2026-12-20'), at('2026-12-21')], [null, 'expected', null]);
  announced(db, '2026-12-10');
  assert.equal(at('2026-12-20'), 'confirmed');
});

test('migration 19 adds its table to a version 18 file and touches nothing else', () => {
  const db = new Database(':memory:');
  applyRegistrySchema(db);
  db.exec('DROP TABLE registry_moon_announcements; PRAGMA user_version = 18');
  const names = () => (db.prepare(`SELECT name || sql AS s FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name`).all() as { s: string }[]).map((r) => r.s);
  const before = names();
  assert.deepEqual(runMigrations(db), { from: 18, to: MIGRATIONS.length, applied: MIGRATIONS.length - 18 });
  const after = names();
  assert.deepEqual(after.filter((s) => !before.includes(s)).map((s) => s.slice(0, 27)), ['registry_moon_announcements']);
  assert.deepEqual(before.filter((s) => !after.includes(s)), []);
});
