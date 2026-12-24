// Animal registry -- correcting an animal's own details.
//
// Name, tag, post and sex live on the identity row; arrival and birth dates live
// in the origin event. Before correctAnimal neither could be changed at all, so
// a typing slip at entry was permanent.
//
// `:memory:` only; writes nothing to disk.

import assert from 'node:assert';
import { after, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

import { addAcquiredAnimal, addFarmBornAnimal, appendLifeEvent } from './entry';
import { correctAnimal } from './correct-animal';
import { RegistryError, isRegistryError } from './errors';
import { recordCalving } from './calving';
import { healthSave } from './health';
import { checkSnapshot } from './invariants';
import { rebuild } from './projectStore';
import { effectiveEvents } from './project';
import { allLactations, allStatuses, eventsForAnimal, getAnimal, snapshot } from './store';
import { harnessApp } from './harness';
import { AS_OF, RECALL, freshDb } from './fixtures';
import type { Db } from './schema';

function refusal(fn: () => unknown): RegistryError {
  try {
    fn();
  } catch (e) {
    if (isRegistryError(e)) return e;
    throw e;
  }
  throw new assert.AssertionError({ message: 'expected a RegistryError, nothing was thrown' });
}

const bought = (db: Db, over: Partial<Parameters<typeof addAcquiredAnimal>[1]> = {}) =>
  addAcquiredAnimal(db, {
    sex: 'female', name: 'Kali', acquired_on: '2019-03-01', date_precision: 'month',
    from: 'Bazaar', provenance: RECALL, asOf: AS_OF, ...over,
  }).animal_id;

const fix = (db: Db, id: string, over: Partial<Parameters<typeof correctAnimal>[1]>) =>
  correctAnimal(db, { animal_id: id, provenance: RECALL, asOf: AS_OF, ...over });

const live = (db: Db, id: string) => effectiveEvents(eventsForAnimal(db, id));
const status = (db: Db, id: string) => allStatuses(db).find((s) => s.animal_id === id)!;

/** Nothing the checks can see is wrong, and a rebuild from the log changes nothing. */
function assertSound(db: Db) {
  assert.deepEqual(checkSnapshot(snapshot(db), AS_OF), []);
  const before = snapshot(db);
  rebuild(db, { asOf: AS_OF });
  assert.deepEqual(snapshot(db), before);
}

function calved(db: Db, dam: string, sex: 'female' | 'male', outcome: 'live' | 'stillborn' = 'live') {
  return recordCalving(db, {
    dam_id: dam, occurred_on: '2023-05-10', date_precision: 'day',
    calf: { sex, outcome }, assistance: 'assisted', provenance: RECALL, asOf: AS_OF,
  });
}

test('adds a tag and post number later and leaves everything else alone', () => {
  const db = freshDb();
  const id = bought(db);
  fix(db, id, { tag_no: 'PK-4412', post_no: '3' });
  assert.deepEqual(getAnimal(db, id), {
    id, name: 'Kali', sex: 'female', species: 'buffalo', origin: 'acquired', post_no: '3', tag_no: 'PK-4412',
  });
  assertSound(db);
});

test('leaves a note saying what changed, from what, why, and who recorded it', () => {
  const db = freshDb();
  const id = bought(db, { tag_no: 'PK-4412' });
  fix(db, id, { name: 'Kaali', tag_no: null, reason: 'spelt wrong', provenance: { ...RECALL, recorded_by: 'someone' } });
  const note = live(db, id).find((e) => e.type === 'note')!;
  assert.equal(note.payload.text, 'Details corrected. Name: Kali → Kaali. Ear tag: PK-4412 → none. Reason: spelt wrong');
  assert.equal(note.recorded_by, 'someone');
  assert.equal(note.occurred_on, AS_OF);
  assert.equal(getAnimal(db, id)!.tag_no, null);
});

test('a departed animal can still be corrected', () => {
  const db = freshDb();
  const id = bought(db);
  appendLifeEvent(db, { animal_id: id, type: 'departure', reason: 'sold', occurred_on: '2022-01-01', date_precision: 'day', provenance: RECALL, asOf: AS_OF });
  fix(db, id, { name: 'Kaali' });
  assert.equal(getAnimal(db, id)!.name, 'Kaali');
  assertSound(db);
});

test('an arrival date is replaced, with its birth date and seller kept', () => {
  const db = freshDb();
  const id = bought(db, { birth_on: '2016-01-01', birth_precision: 'estimated' });
  fix(db, id, { origin_on: '2019-06-14', origin_precision: 'day' });
  const all = eventsForAnimal(db, id).filter((e) => e.type === 'acquired');
  assert.equal(all.length, 2);
  const now = live(db, id).find((e) => e.type === 'acquired')!;
  assert.equal(now.occurred_on, '2019-06-14');
  assert.equal(now.supersedes_id, all.find((e) => e.id !== now.id)!.id);
  assert.equal(now.payload.from, 'Bazaar');
  assert.equal(now.payload.estimated_birth_on, '2016-01-01');
  assertSound(db);
});

test('a birth date can be added to, changed on, and cleared from a bought animal', () => {
  const db = freshDb();
  const id = bought(db);
  fix(db, id, { birth: { on: '2016-01-01', precision: 'year' } });
  assert.equal(status(db, id).birth_on, '2016-01-01');
  fix(db, id, { birth: null });
  assert.equal(status(db, id).birth_on, null);
  assert.equal(live(db, id).filter((e) => e.type === 'acquired').length, 1);
  assertSound(db);
});

test('an animal born here with no known mother has its birth date replaced', () => {
  const db = freshDb();
  const id = addFarmBornAnimal(db, { sex: 'female', birth_on: '2016-01-01', birth_precision: 'estimated', sire_ref: 'Raja', provenance: RECALL, asOf: AS_OF }).animal_id;
  fix(db, id, { origin_on: '2017-03-01', origin_precision: 'month' });
  assert.equal(status(db, id).birth_on, '2017-03-01');
  assert.equal(live(db, id)[0].payload.sire_ref, 'Raja');
  assertSound(db);
});

test("a calf's birth date is refused here and points at its mother's calving", () => {
  const db = freshDb();
  const dam = bought(db);
  const calf = calved(db, dam, 'female').calf_id;
  const e = refusal(() => fix(db, calf, { origin_on: '2023-05-11', origin_precision: 'day' }));
  assert.equal(e.code, 'inconsistent_pair');
  assert.equal(e.field, 'origin_on');
  assert.match(e.message, new RegExp(dam));
});

test('an origin date after something already recorded is refused', () => {
  const db = freshDb();
  const id = bought(db);
  calved(db, id, 'female');
  assert.equal(refusal(() => fix(db, id, { origin_on: '2024-01-01', origin_precision: 'year' })).code, 'event_before_origin');
});

test('an arrival date after a dose already given is refused, naming the dose', () => {
  const db = freshDb();
  const id = bought(db);
  healthSave(db, 'administrations', {
    recorded_by: 'someone', source_form: 'recall', occurred_on: '2020-02-01', date_precision: 'day', animal_id: id,
    product_name: 'Fixture vaccine', kind: 'vaccine', amount: 1, unit: 'dose', route: 'injection', administrator: 'vet',
  });
  const e = refusal(() => fix(db, id, { origin_on: '2021-01-01', origin_precision: 'day' }));
  assert.equal(e.field, 'origin_on');
  assert.match(e.message, /2020-02-01/);
});

test('a birth date after the arrival date is refused', () => {
  const db = freshDb();
  const id = bought(db);
  const e = refusal(() => fix(db, id, { birth: { on: '2020-01-01', precision: 'year' } }));
  assert.equal(e.field, 'birth_on');
});

test("a calf's sex changes on the calf, its birth and its mother's calving together", () => {
  const db = freshDb();
  const dam = bought(db);
  const r = calved(db, dam, 'female', 'stillborn');
  fix(db, r.calf_id, { sex: 'male' });
  assert.equal(getAnimal(db, r.calf_id)!.sex, 'male');
  const calving = live(db, dam).find((e) => e.type === 'calving')!;
  assert.equal(calving.supersedes_id, r.calving_event_id);
  assert.equal(calving.payload.calf_sex, 'male');
  assert.equal(calving.payload.outcome, 'stillborn');
  assert.equal(calving.payload.assistance, 'assisted');
  assert.equal(calving.occurred_on, '2023-05-10');
  const birth = live(db, r.calf_id).find((e) => e.type === 'birth')!;
  assert.equal(birth.payload.sex, 'male');
  assert.equal(birth.payload.calving_event_id, calving.id);
  assert.equal(allLactations(db).length, 1);
  assertSound(db);
});

test('the sex of an animal with a female record cannot become male', () => {
  const db = freshDb();
  const id = bought(db);
  calved(db, id, 'female');
  const e = refusal(() => fix(db, id, { sex: 'male' }));
  assert.equal(e.code, 'sex_mismatch');
  assert.equal(e.field, 'sex');
  assert.equal(getAnimal(db, id)!.sex, 'female');
});

test('a correction that changes nothing, or names nobody, is refused and writes nothing', () => {
  const db = freshDb();
  const id = bought(db);
  assert.equal(refusal(() => fix(db, id, { name: 'Kali', origin_on: '2019-03-01', origin_precision: 'month' })).code, 'invalid_payload');
  assert.equal(refusal(() => fix(db, 'BD-0099', { name: 'X' })).code, 'unknown_animal');
  assert.equal(eventsForAnimal(db, id).length, 1);
});

test('a refused date leaves the name beside it unchanged too', () => {
  const db = freshDb();
  const id = bought(db);
  refusal(() => fix(db, id, { name: 'Other', birth: { on: '2020-01-01', precision: 'year' } }));
  assert.equal(getAnimal(db, id)!.name, 'Kali');
  assert.equal(eventsForAnimal(db, id).length, 1);
});

// ---------------------------------------------------------------------------
// the route
// ---------------------------------------------------------------------------

const servers: Server[] = [];
after(() => servers.forEach((s) => s.close()));

async function post(db: Db, path: string, body: object) {
  const server = harnessApp(db).listen(0);
  servers.push(server);
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/api/registry${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as unknown };
}

const WHO = { source_form: 'recall', recorded_by: 'someone' };

test('the route changes only what the body names, and null clears', async () => {
  const db = freshDb();
  const id = bought(db, { tag_no: 'PK-1', post_no: '3' });
  const r = await post(db, `/animals/${id}/correction`, { tag_no: null, name: 'Kaali', ...WHO });
  assert.equal(r.status, 201);
  const a = getAnimal(db, id)!;
  assert.deepEqual([a.name, a.tag_no, a.post_no], ['Kaali', null, '3']);
  assert.equal((r.body as { animal: { animal: { name: string } } }).animal.animal.name, 'Kaali');
});

test('the route refuses a date without its precision', async () => {
  const db = freshDb();
  const id = bought(db);
  const r = await post(db, `/animals/${id}/correction`, { origin_on: '2019-06-14', ...WHO });
  assert.equal(r.status, 400);
  assert.equal((r.body as { error: string }).error, 'precision_not_defaulted');
});
