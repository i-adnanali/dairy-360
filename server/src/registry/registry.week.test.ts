// The week sheet: seven days of dispatch read at once, and saved figure by
// figure. What it may do that the session sheet may not is leave a buyer open.

import assert from 'node:assert';
import Database from 'better-sqlite3';
import { test } from 'node:test';

import { addDestination, setPrice, updateDestination } from './destinations';
import { dispatchSheet, saveDispatchSession } from './dispatch';
import { dispatchWeek, saveDispatchWeek } from './dispatch-week';
import { isRegistryError } from './errors';
import { balances } from './ledger';
import { applyRegistrySchema } from './schema';
import type { DispatchEntryInput } from './dispatch';
import type { MilkingSession } from './types';

const PROV = { source_form: 'direct_entry' as const, recorded_by: 'adnan' };

function farm() {
  const db = new Database(':memory:');
  applyRegistrySchema(db);
  const add = (name: string, kind: 'dodhi' | 'household' | 'home', over: object = {}) =>
    addDestination(db, { name, kind, standing: true, started_on: '2026-01-01', recorded_by: 'adnan', ...over });
  const dodhi = add('Bashir (dodhi)', 'dodhi');
  const home = add('Home', 'home');
  const ali = add('Ali (next door)', 'household', { standing: false });
  const zain = add('Zain', 'household', { standing_session: 'morning' });
  for (const [d, minor] of [[dodhi, 700_000], [ali, 900_000], [zain, 800_000]] as const)
    setPrice(db, { destination_id: d.id, effective_from: '2026-01-01', price_minor: minor, price_unit_litres: 40, recorded_by: 'adnan' });
  return { db, dodhi, home, ali, zain };
}
const took = (id: string, litres: number): DispatchEntryInput => ({ destination_id: id, status: 'taken', litres });
const code = (fn: () => unknown): string => {
  try { fn(); } catch (e) { if (isRegistryError(e)) return e.code; throw e; }
  throw new assert.AssertionError({ message: 'expected a RegistryError, nothing was thrown' });
};
const rowsOn = (db: Database.Database, on: string, session: MilkingSession) => {
  const s = dispatchSheet(db, { occurred_on: on, session });
  return [...s.standing, ...s.occasional].filter((r) => r.existing).map((r) => [r.name, r.existing!.status, r.existing!.litres]);
};

test('a week is seven days ending on the day asked for, morning before evening', () => {
  const { db } = farm();
  const w = dispatchWeek(db, '2026-02-07');
  assert.equal(w.from_on, '2026-02-01');
  assert.equal(w.to_on, '2026-02-07');
  assert.equal(w.sessions.length, 14);
  assert.deepEqual(w.sessions.slice(0, 3), [
    { occurred_on: '2026-02-01', session: 'morning' },
    { occurred_on: '2026-02-01', session: 'evening' },
    { occurred_on: '2026-02-02', session: 'morning' },
  ]);
  for (const r of w.rows) assert.equal(r.cells.length, 14);
  assert.equal(code(() => dispatchWeek(db, 'bad')), 'invalid_payload');
  db.close();
});

test('regular buyers come first, and a cell says whether an answer is expected', () => {
  const { db } = farm();
  const w = dispatchWeek(db, '2026-02-07');
  assert.deepEqual(w.rows.map((r) => r.name), ['Bashir (dodhi)', 'Home', 'Zain', 'Ali (next door)']);
  const of = (name: string) => w.rows.find((r) => r.name === name)!;
  assert.deepEqual(of('Bashir (dodhi)').cells.slice(0, 2).map((c) => c.expected), [true, true]);
  assert.deepEqual(of('Zain').cells.slice(0, 2).map((c) => c.expected), [true, false]);
  assert.deepEqual(of('Ali (next door)').cells.slice(0, 2).map((c) => c.expected), [false, false]);
  assert.equal(of('Home').balance_minor, null);
  assert.equal(of('Zain').balance_minor, 0);
  db.close();
});

test('a buyer who starts or stops inside the week is closed on the other days', () => {
  const { db, zain } = farm();
  const late = addDestination(db, { name: 'Late starter', kind: 'household', standing: true, started_on: '2026-02-06', recorded_by: 'adnan' });
  updateDestination(db, zain.id, { ended_on: '2026-02-02', recorded_by: 'adnan' } as never);
  const w = dispatchWeek(db, '2026-02-07');
  const active = (id: string) => w.rows.find((r) => r.destination_id === id)!.cells.filter((c) => c.active).map((c) => c.occurred_on.slice(-2));
  assert.deepEqual(active(late.id), ['06', '06', '07', '07']);
  assert.deepEqual(active(zain.id), ['01', '01', '02', '02']);
  // Nobody is on the sheet for a week they never bought in.
  assert.equal(dispatchWeek(db, '2026-01-31').rows.some((r) => r.destination_id === late.id), false);
  db.close();
});

test('a cell carries the price it was sold at, else the one in force that day', () => {
  const { db, dodhi } = farm();
  saveDispatchWeek(db, { sessions: [{ occurred_on: '2026-02-05', session: 'morning', entries: [took(dodhi.id, 8)] }], provenance: PROV });
  setPrice(db, { destination_id: dodhi.id, effective_from: '2026-02-04', price_minor: 720_000, price_unit_litres: 40, recorded_by: 'adnan' });
  const cells = dispatchWeek(db, '2026-02-07').rows.find((r) => r.destination_id === dodhi.id)!.cells;
  const at = (on: string) => cells.find((c) => c.occurred_on === on && c.session === 'morning')!.price_minor;
  assert.deepEqual([at('2026-02-03'), at('2026-02-04'), at('2026-02-05')], [700_000, 720_000, 700_000]);
  db.close();
});

test('"usual" is the middle of recent figures, so one slip does not move it', () => {
  const { db, dodhi, zain } = farm();
  const sessions = [8, 8, 80, 7, 9].map((l, i) => ({ occurred_on: `2026-02-0${i + 1}`, session: 'morning' as const, entries: [took(dodhi.id, l)] }));
  saveDispatchWeek(db, { sessions, provenance: PROV });
  const w = dispatchWeek(db, '2026-02-07');
  assert.deepEqual(w.rows.find((r) => r.destination_id === dodhi.id)!.usual, { morning: 8, evening: null });
  assert.deepEqual(w.rows.find((r) => r.destination_id === zain.id)!.usual, { morning: null, evening: null });
  db.close();
});

test('nothing is owed for the days before the first record', () => {
  const { db, home } = farm();
  const gaps = () => dispatchWeek(db, '2026-02-07').rows.find((r) => r.destination_id === home.id)!
    .cells.filter((c) => c.expected).map((c) => c.occurred_on.slice(-2));
  assert.equal(gaps().length, 14, 'an empty farm is asked for the whole week');
  saveDispatchWeek(db, { sessions: [{ occurred_on: '2026-02-05', session: 'evening', entries: [took(home.id, 3)] }], provenance: PROV });
  assert.deepEqual(gaps(), ['05', '05', '06', '06', '07', '07']);
  db.close();
});

test('several sessions save together, and a buyer still to come stays open', () => {
  const { db, dodhi, home } = farm();
  const r = saveDispatchWeek(db, {
    sessions: [
      { occurred_on: '2026-02-01', session: 'morning', entries: [took(home.id, 3)] },
      { occurred_on: '2026-02-01', session: 'evening', entries: [took(home.id, 4), took(dodhi.id, 7)] },
    ],
    provenance: PROV,
  });
  assert.deepEqual(r, { sessions: 2, added: 3, updated: 0, removed: 0 });
  assert.deepEqual(rowsOn(db, '2026-02-01', 'morning'), [['Home', 'taken', 3]]);
  assert.equal(balances(db).find((b) => b.destination_id === dodhi.id)!.balance_minor, 122_500);
  db.close();
});

test('the session sheet still refuses a gap', () => {
  const { db, home } = farm();
  assert.equal(
    code(() => saveDispatchSession(db, { occurred_on: '2026-02-01', session: 'evening', entries: [took(home.id, 4)], provenance: PROV })),
    'untouched_standing_destination',
  );
  db.close();
});

test('a correction touches only the figure sent, and keeps its price and reason', () => {
  const { db, dodhi, home } = farm();
  saveDispatchWeek(db, {
    sessions: [{ occurred_on: '2026-02-01', session: 'morning', entries: [took(dodhi.id, 8), { destination_id: home.id, status: 'none', reason: 'away' }] }],
    provenance: PROV,
  });
  const r = saveDispatchWeek(db, {
    sessions: [{ occurred_on: '2026-02-01', session: 'morning', entries: [took(dodhi.id, 8.5)] }],
    provenance: { ...PROV, recorded_by: 'someone else' },
  });
  assert.deepEqual(r, { sessions: 1, added: 0, updated: 1, removed: 0 });
  const s = dispatchSheet(db, { occurred_on: '2026-02-01', session: 'morning' });
  const house = s.standing.find((x) => x.destination_id === home.id)!.existing!;
  assert.deepEqual([house.reason, house.recorded_by], ['away', 'adnan']);
  db.close();
});

test('a cleared figure is taken off, also for a regular buyer', () => {
  const { db, dodhi } = farm();
  const day = { occurred_on: '2026-02-01', session: 'morning' as const };
  saveDispatchWeek(db, { sessions: [{ ...day, entries: [took(dodhi.id, 8)] }], provenance: PROV });
  const r = saveDispatchWeek(db, { sessions: [{ ...day, entries: [], removed: [dodhi.id] }], provenance: PROV });
  assert.deepEqual(r, { sessions: 1, added: 0, updated: 0, removed: 1 });
  assert.deepEqual(rowsOn(db, day.occurred_on, day.session), []);
  db.close();
});

test('one refused figure saves nothing at all', () => {
  const { db, home } = farm();
  const unpriced = addDestination(db, { name: 'No price', kind: 'shop' as never, standing: true, started_on: '2026-01-01', recorded_by: 'adnan' });
  const c = code(() =>
    saveDispatchWeek(db, {
      sessions: [
        { occurred_on: '2026-02-01', session: 'morning', entries: [took(home.id, 3)] },
        { occurred_on: '2026-02-02', session: 'morning', entries: [took(unpriced.id, 2)] },
      ],
      provenance: PROV,
    }),
  );
  assert.equal(c, 'no_price_in_force');
  assert.deepEqual(rowsOn(db, '2026-02-01', 'morning'), []);
  db.close();
});

test('an empty save and a session sent twice are refused', () => {
  const { db, home } = farm();
  const s = { occurred_on: '2026-02-01', session: 'morning' as const, entries: [took(home.id, 3)] };
  assert.equal(code(() => saveDispatchWeek(db, { sessions: [], provenance: PROV })), 'invalid_payload');
  assert.equal(code(() => saveDispatchWeek(db, { sessions: [s, s], provenance: PROV })), 'invalid_payload');
  db.close();
});
