// Nothing that is recorded as having HAPPENED may be dated after today.
//
// Over real HTTP, because the rule lives where a request arrives: the domain
// functions stay free of the clock, so fixtures and rebuilds keep working at any
// date. One table, so a new dated write is one line here.

import assert from 'node:assert';
import { after, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

import { freshDb } from './fixtures';
import { harnessApp } from './harness';
import { farmToday } from './time';

const PROV = { source_form: 'direct_entry', recorded_by: 'adnan' };
const today = farmToday();
const shift = (days: number) => {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const tomorrow = shift(1);
const nextYear = `${Number(today.slice(0, 4)) + 1}-01-01`;

const open: Server[] = [];
after(() => {
  for (const s of open) s.close();
});
let seq = 0;

async function serve() {
  const server = harnessApp(freshDb()).listen(0, '127.0.0.1');
  open.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return async (path: string, payload: Record<string, unknown>) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/registry${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': `future-${++seq}` },
      body: JSON.stringify({ ...PROV, ...payload }),
    });
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
}

const day = { date_precision: 'day' };
const wages = (from_on: string) => ({
  from_on: shift(-20), to_on: shift(10), entries: [{ engagement_id: 'x', from_on, amount_minor: 1 }],
});

/** What is sent, dated `on`, and the field the refusal must point at. */
const WRITES: [name: string, path: string, body: (on: string) => Record<string, unknown>, field: string][] = [
  ['an arrival', '/animals', (on) => ({ sex: 'female', acquired_on: on, ...day }), 'occurred_on'],
  ['the birth of an animal that arrived', '/animals',
    (on) => ({ sex: 'female', acquired_on: today, ...day, birth_on: on, birth_precision: 'day' }), 'birth_on'],
  ['a farm birth', '/animals/born-here', (on) => ({ sex: 'female', birth_on: on, birth_precision: 'day' }), 'birth_on'],
  ['a corrected arrival', '/animals/BD-0001/correction', (on) => ({ origin_on: on, origin_precision: 'day' }), 'origin_on'],
  ['a corrected birth', '/animals/BD-0001/correction', (on) => ({ birth_on: on, birth_precision: 'day' }), 'birth_on'],
  ['a life event', '/events', (on) => ({ animal_id: 'BD-0001', type: 'note', text: 'x', occurred_on: on, ...day }), 'occurred_on'],
  ['a service', '/breeding/events',
    (on) => ({ animal_id: 'BD-0001', type: 'insemination', payload: {}, occurred_on: on, ...day }), 'occurred_on'],
  ['a calving', '/calvings',
    (on) => ({ dam_id: 'BD-0001', calf_sex: 'female', outcome: 'live', occurred_on: on, ...day }), 'occurred_on'],
  ['a corrected calving', '/calvings/evt_x/correction', (on) => ({ occurred_on: on, ...day }), 'occurred_on'],
  ['a milking', '/milking/session', (on) => ({ occurred_on: on, session: 'morning', entries: [] }), 'occurred_on'],
  ['a dispatch', '/dispatch/session', (on) => ({ occurred_on: on, session: 'morning', entries: [] }), 'occurred_on'],
  ['a week of dispatch', '/dispatch/week', (on) => ({ sessions: [{ occurred_on: on, session: 'morning', entries: [] }] }), 'occurred_on'],
  ['a buyer payment', '/payments',
    (on) => ({ destination_id: 'x', occurred_on: on, amount_minor: 1, method: 'cash' }), 'occurred_on'],
  ['a wage payment', '/wage-payments',
    (on) => ({ person_id: 'x', occurred_on: on, amount_minor: 1, method: 'cash' }), 'occurred_on'],
  ['a wage for days not begun', '/payroll/run', wages, 'entries'],
  ['a feeding day', '/feed/daily', (on) => ({ revision: 0, on }), 'on'],
  ['a corrected feeding day', '/feed/daily/x', (on) => ({ revision: 1, on }), 'on'],
  ['a feed purchase', '/feed/purchases', (on) => ({ revision: 0, on }), 'on'],
  ['a crop expense', '/feed/expenses', (on) => ({ revision: 0, on }), 'on'],
];

test('no write accepts a date that has not happened, and each says which field', async () => {
  const post = await serve();
  for (const [name, path, body, field] of WRITES) {
    const r = await post(path, body(tomorrow));
    assert.equal(r.status, 400, name);
    assert.equal(r.body.error, 'date_in_future', `${name}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.field, field, name);
    assert.match(r.body.message, new RegExp(tomorrow), name);

    const now = await post(path, body(today));
    assert.notEqual(now.body.error, 'date_in_future', `${name}, dated today`);
  }
});

test('a date known only to the month or year is judged by when that period began', async () => {
  const post = await serve();
  const arrival = (on: string, precision: string) =>
    post('/animals', { sex: 'female', acquired_on: on, date_precision: precision });
  assert.equal((await arrival(`${today.slice(0, 7)}-01`, 'month')).status, 201);
  assert.equal((await arrival(`${today.slice(0, 4)}-01-01`, 'year')).status, 201);
  assert.equal((await arrival(nextYear, 'year')).body.error, 'date_in_future');
});

test("a month's payroll may be saved before the month is over", async () => {
  const post = await serve();
  const r = await post('/payroll/run', { from_on: shift(-20), to_on: shift(10), entries: [] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
});

test('a price may still be agreed from a day to come', async () => {
  const post = await serve();
  const buyer = await post('/destinations', {
    name: 'Bashir', kind: 'dodhi', standing: true, started_on: '2026-01-01',
  });
  const r = await post(`/destinations/${buyer.body.id}/prices`, {
    effective_from: tomorrow, price_minor: 700_000, price_unit_litres: 40,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
});
