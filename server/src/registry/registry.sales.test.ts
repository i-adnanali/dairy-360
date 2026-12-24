// Animal registry -- destinations, the daily dispatch sheet and the ledger.
//
// Three claims carry this file, and each of them is a place where the design
// deliberately diverges from something that already exists in the repo:
//
//   1. A STANDING destination must be answered in every session and an
//      OCCASIONAL one must not be. Get this backwards in either direction and
//      the sheet either lies about completeness or trains people to click past
//      it (docs/records/REGISTRY_SALES.md §4.1a).
//   2. The price is CAPTURED WITH ITS LOT SIZE at entry time, so a later price
//      change cannot re-price history -- the defect §2 found in the demo tables.
//   3. The balance is DERIVED from rows, never stored, so partial payment and
//      credit are ordinary states rather than special cases.

import assert from 'node:assert';
import Database from 'better-sqlite3';
import { test } from 'node:test';

import {
  activeOn,
  addDestination,
  destinationList,
  expectedIn,
  getDestination,
  priceInForce,
  setPrice,
  updateDestination,
} from './destinations';
import {
  dispatchSheet,
  deleteDispatches,
  reconcile,
  reconcileRange,
  saveDispatchSession,
  sessionProduction,
  previousSession,
  dispatchAmountMinor,
  RECENT_INCOMPLETE,
} from './dispatch';
import { balanceMinor, balances, recordPayment, statement } from './ledger';
import { formatMinor } from './money';
import { dayBoard } from './overview';
import { applyRegistrySchema } from './schema';
import { isRegistryError } from './errors';
import { addDays } from './reproduction';
import { finishedThrough } from './time';
import type { Db } from './schema';
import type { DispatchEntryInput } from './dispatch';
import type { DestinationPriceRow, DestinationRow, DispatchRow } from './types';

const PROV = { source_form: 'direct_entry' as const, recorded_by: 'adnan' };
const RS_7000_PER_40L = 700_000;
const RS_9000_PER_40L = 900_000;

/**
 * The harness farm: one dodhi and two households, plus home -- the shape the
 * farm actually reported. Names are invented, and must stay that way: real
 * buyers are entered through the screen, into dairy.db, by the farm.
 */
function farm(): { db: Db; dodhi: DestinationRow; home: DestinationRow; ali: DestinationRow; bibi: DestinationRow } {
  const db = new Database(':memory:');
  applyRegistrySchema(db);
  const dodhi = addDestination(db, {
    name: 'Bashir (dodhi)', kind: 'dodhi', standing: true,
    started_on: '2026-01-01', recorded_by: 'adnan',
  });
  const home = addDestination(db, {
    name: 'Home', kind: 'home', standing: true,
    started_on: '2026-01-01', recorded_by: 'adnan',
  });
  const ali = addDestination(db, {
    name: 'Ali (next door)', kind: 'household', standing: false,
    started_on: '2026-01-01', recorded_by: 'adnan',
  });
  const bibi = addDestination(db, {
    name: 'Bibi (corner house)', kind: 'household', standing: false,
    started_on: '2026-01-01', recorded_by: 'adnan',
  });
  setPrice(db, {
    destination_id: dodhi.id, effective_from: '2026-01-01',
    price_minor: RS_7000_PER_40L, price_unit_litres: 40, recorded_by: 'adnan',
  });
  for (const h of [ali, bibi]) {
    setPrice(db, {
      destination_id: h.id, effective_from: '2026-01-01',
      price_minor: RS_9000_PER_40L, price_unit_litres: 40, recorded_by: 'adnan',
    });
  }
  return { db, dodhi, home, ali, bibi };
}

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (isRegistryError(e)) return e.code;
    throw e;
  }
  throw new assert.AssertionError({ message: 'expected a RegistryError, nothing was thrown' });
};

// ---------------------------------------------------------------------------
// Destinations
// ---------------------------------------------------------------------------

test('home is never billable, and asking for it is refused with a reason', () => {
  const { db, home } = farm();
  assert.equal(home.billable, false);
  assert.equal(
    code(() =>
      addDestination(db, {
        name: 'Home 2', kind: 'home', billable: true, standing: true,
        started_on: '2026-01-01', recorded_by: 'adnan',
      }),
    ),
    'invalid_payload',
  );
  db.close();
});

test('a non-billable destination cannot be priced or paid', () => {
  // The structural defence: home has no price rows, so it cannot produce an
  // amount, cannot appear in a balance and cannot be invoiced.
  const { db, home } = farm();
  assert.equal(
    code(() =>
      setPrice(db, {
        destination_id: home.id, effective_from: '2026-01-01',
        price_minor: 1, price_unit_litres: 40, recorded_by: 'adnan',
      }),
    ),
    'not_billable',
  );
  assert.equal(
    code(() =>
      recordPayment(db, {
        destination_id: home.id, occurred_on: '2026-02-01',
        amount_minor: 100, method: 'cash', recorded_by: 'adnan',
      }),
    ),
    'not_billable',
  );
  db.close();
});

test('activeOn is a RANGE, and the closing day is inclusive', () => {
  const d = {
    started_on: '2026-01-01',
    ended_on: '2026-06-30',
  } as DestinationRow;
  assert.equal(activeOn(d, '2025-12-31'), false);
  assert.equal(activeOn(d, '2026-01-01'), true);
  assert.equal(activeOn(d, '2026-06-30'), true, 'the last day may still carry a delivery');
  assert.equal(activeOn(d, '2026-07-01'), false);
  assert.equal(activeOn({ ...d, ended_on: null }, '2030-01-01'), true);
});

test('a destination is amendable in place, but kind, billable and started_on are not', () => {
  const { db, ali } = farm();
  const updated = updateDestination(db, ali.id, {
    contact: '+92-300-0000000', standing: true, recorded_by: 'adnan',
  });
  assert.equal(updated.contact, '+92-300-0000000');
  assert.equal(updated.standing, true, 'a household that starts coming daily becomes standing');
  // The unamendable three are not in the patch type at all -- asserted by
  // reading the row back rather than by attempting an edit the compiler stops.
  assert.equal(updated.kind, 'household');
  assert.equal(updated.billable, true);
  assert.equal(updated.started_on, ali.started_on);
  db.close();
});

test('a closing date before the start is refused', () => {
  const { db, ali } = farm();
  assert.equal(
    code(() => updateDestination(db, ali.id, { ended_on: '2025-06-01', recorded_by: 'adnan' })),
    'invalid_payload',
  );
  db.close();
});

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

test('priceInForce is the latest agreement at or before the date', () => {
  const p = (id: string, from: string, minor: number): DestinationPriceRow => ({
    id, destination_id: 'dst_1', effective_from: from, price_minor: minor,
    price_unit_litres: 40, recorded_by: 'a', recorded_at: 't', note: null,
  });
  const prices = [p('a', '2026-01-01', 700_000), p('b', '2026-04-01', 900_000)];
  assert.equal(priceInForce(prices, '2025-12-31'), null, 'before any agreement');
  assert.equal(priceInForce(prices, '2026-01-01')?.id, 'a');
  assert.equal(priceInForce(prices, '2026-03-31')?.id, 'a');
  assert.equal(priceInForce(prices, '2026-04-01')?.id, 'b', 'effective_from is inclusive');
  assert.equal(priceInForce(prices, '2030-01-01')?.id, 'b');
});

test('A PRICE CHANGE DOES NOT RE-PRICE HISTORY -- the defect the demo tables have', () => {
  // This is the assertion the whole two-layer design exists for. `vendors`
  // holds one mutable price_per_litre, so raising it rewrites what every past
  // delivery was worth.
  const { db, dodhi } = farm();
  saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'morning',
    entries: [
      { destination_id: dodhi.id, status: 'taken', litres: 40 },
      ...home(db),
    ],
    provenance: PROV,
  });
  const before = statement(db, dodhi.id)!.billed_minor;
  assert.equal(before, RS_7000_PER_40L);

  // The rate goes up in April.
  setPrice(db, {
    destination_id: dodhi.id, effective_from: '2026-04-01',
    price_minor: RS_9000_PER_40L, price_unit_litres: 40, recorded_by: 'adnan',
  });

  assert.equal(
    statement(db, dodhi.id)!.billed_minor,
    before,
    'February is still billed at February prices',
  );
  db.close();
});

test('re-setting a price for the same date CORRECTS it and keeps one row', () => {
  const { db, dodhi } = farm();
  const corrected = setPrice(db, {
    destination_id: dodhi.id, effective_from: '2026-01-01',
    price_minor: 710_000, price_unit_litres: 40, recorded_by: 'adnan',
    note: 'typed 7000, agreed 7100',
  });
  assert.equal(corrected.price_minor, 710_000);
  const rows = db
    .prepare(`SELECT COUNT(*) n FROM registry_destination_prices WHERE destination_id = ?`)
    .get(dodhi.id) as { n: number };
  assert.equal(rows.n, 1, 'a correction is not a second agreement');
  db.close();
});

test('a lot size is required and never assumed', () => {
  const { db, dodhi } = farm();
  for (const bad of [0, -40, Number.NaN]) {
    assert.equal(
      code(() =>
        setPrice(db, {
          destination_id: dodhi.id, effective_from: '2026-05-01',
          price_minor: 700_000, price_unit_litres: bad, recorded_by: 'adnan',
        }),
      ),
      'invalid_payload',
    );
  }
  db.close();
});

// ---------------------------------------------------------------------------
// The dispatch sheet
// ---------------------------------------------------------------------------

/** Home always has to answer, so most sessions below need this. */
const home = (db: Db) => {
  const h = db.prepare(`SELECT id FROM registry_destinations WHERE kind='home'`).get() as {
    id: string;
  };
  return [{ destination_id: h.id, status: 'taken' as const, litres: 3 }];
};

test('AN UNANSWERED STANDING DESTINATION BLOCKS THE SAVE, and names itself', () => {
  const { db, dodhi } = farm();
  let message = '';
  try {
    saveDispatchSession(db, {
      occurred_on: '2026-02-01', session: 'morning',
      entries: [{ destination_id: dodhi.id, status: 'taken', litres: 40 }],
      provenance: PROV,
    });
  } catch (e) {
    if (!isRegistryError(e)) throw e;
    assert.equal(e.code, 'untouched_standing_destination');
    message = e.message;
  }
  assert.match(message, /Home/, 'the refusal names who is missing');
  assert.equal(
    (db.prepare(`SELECT COUNT(*) n FROM registry_dispatches`).get() as { n: number }).n,
    0,
    'ALL ROWS OR NONE -- the dodhi row must not have landed either',
  );
  db.close();
});

test('AN ABSENT OCCASIONAL DESTINATION IS NOT AN ERROR -- it is their normal state', () => {
  // The other half of §4.1a, and the one that would be easy to get wrong by
  // copying the milking roster wholesale.
  const { db, dodhi } = farm();
  const r = saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'morning',
    entries: [{ destination_id: dodhi.id, status: 'taken', litres: 40 }, ...home(db)],
    provenance: PROV,
  });
  assert.equal(r.written, 2, 'the two households wrote nothing and that is fine');
  db.close();
});

test('a standing destination may answer "none", which is a real recorded fact', () => {
  const { db, dodhi } = farm();
  const r = saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'evening',
    entries: [
      { destination_id: dodhi.id, status: 'none', reason: 'did not come' },
      ...home(db),
    ],
    provenance: PROV,
  });
  assert.equal(r.none, 1);
  assert.equal(r.rows.find((x) => x.destination_id === dodhi.id)!.reason, 'did not come');
  db.close();
});

test('THE PRICE AND ITS LOT SIZE ARE CAPTURED ON THE ROW', () => {
  const { db, dodhi } = farm();
  const r = saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'morning',
    entries: [{ destination_id: dodhi.id, status: 'taken', litres: 12.5 }, ...home(db)],
    provenance: PROV,
  });
  const row = r.rows.find((x) => x.destination_id === dodhi.id)!;
  assert.equal(row.price_minor, RS_7000_PER_40L);
  assert.equal(row.price_unit_litres, 40, 'without this the amount is 40x wrong');
  assert.equal(dispatchAmountMinor(row), 218_750);
  assert.equal(formatMinor(dispatchAmountMinor(row)), 'Rs 2,187.50');
  db.close();
});

test('home takes milk but is never priced', () => {
  const { db, dodhi, home: h } = farm();
  const r = saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'morning',
    entries: [
      { destination_id: dodhi.id, status: 'taken', litres: 40 },
      { destination_id: h.id, status: 'taken', litres: 3 },
    ],
    provenance: PROV,
  });
  const homeRow = r.rows.find((x) => x.destination_id === h.id)!;
  assert.equal(homeRow.litres, 3);
  assert.equal(homeRow.price_minor, null);
  assert.equal(dispatchAmountMinor(homeRow), 0);
  assert.equal(r.amount_minor, RS_7000_PER_40L, 'only the dodhi is billed');
  db.close();
});

test('a billable sale with no agreed price is REFUSED, not billed at zero', () => {
  // A free sale is a decision somebody has to have made. A silent zero is how
  // it gets made by nobody.
  const { db, dodhi } = farm();
  const late = addDestination(db, {
    name: 'New shop', kind: 'shop', standing: false,
    started_on: '2026-01-01', recorded_by: 'adnan',
  });
  assert.equal(
    code(() =>
      saveDispatchSession(db, {
        occurred_on: '2026-02-01', session: 'morning',
        entries: [
          { destination_id: dodhi.id, status: 'taken', litres: 40 },
          { destination_id: late.id, status: 'taken', litres: 5 },
          ...home(db),
        ],
        provenance: PROV,
      }),
    ),
    'no_price_in_force',
  );
  db.close();
});

test('a dispatch outside the destination range is refused', () => {
  const { db, dodhi, ali } = farm();
  updateDestination(db, ali.id, { ended_on: '2026-01-31', recorded_by: 'adnan' });
  assert.equal(
    code(() =>
      saveDispatchSession(db, {
        occurred_on: '2026-02-01', session: 'morning',
        entries: [
          { destination_id: dodhi.id, status: 'taken', litres: 40 },
          { destination_id: ali.id, status: 'taken', litres: 2 },
          ...home(db),
        ],
        provenance: PROV,
      }),
    ),
    'destination_not_active',
  );
  db.close();
});

test('re-saving a session CORRECTS in place rather than duplicating', () => {
  const { db, dodhi } = farm();
  const entries = (l: number) => ({
    occurred_on: '2026-02-01', session: 'morning' as const,
    entries: [{ destination_id: dodhi.id, status: 'taken' as const, litres: l }, ...home(db)],
    provenance: PROV,
  });
  saveDispatchSession(db, entries(40));
  const second = saveDispatchSession(db, entries(38));
  assert.equal(second.updated, 1, 'home was not touched, so it is not a correction');
  assert.equal(
    (db.prepare(`SELECT COUNT(*) n FROM registry_dispatches`).get() as { n: number }).n,
    2,
  );
  assert.equal(statement(db, dodhi.id)!.litres, 38);
  db.close();
});

// --- what a correction leaves alone --------------------------------------------

/** A saved morning: the dodhi, home and Ali, handed over by Bilal, from recall. */
function savedMorning() {
  const f = farm();
  const day = { occurred_on: '2026-02-01', session: 'morning' as const };
  const taken = (id: string, litres: number) => ({ destination_id: id, status: 'taken' as const, litres });
  saveDispatchSession(f.db, {
    ...day, observed_by: 'Bilal', occurred_time: '06:30',
    entries: [taken(f.dodhi.id, 40), { ...taken(f.home.id, 5), note: 'for guests' }, taken(f.ali.id, 4)],
    provenance: { source_form: 'recall', recorded_by: 'first' },
  });
  const row = (id: string) =>
    f.db.prepare(`SELECT * FROM registry_dispatches WHERE destination_id = ?`).get(id) as DispatchRow | undefined;
  return { ...f, day, taken, row };
}

test('correcting one buyer leaves every other row exactly as it was saved', () => {
  const { db, day, taken, row, dodhi, home: h, ali } = savedMorning();
  const before = [row(h.id), row(ali.id)];
  const r = saveDispatchSession(db, {
    ...day, provenance: { source_form: 'direct_entry', recorded_by: 'second' },
    entries: [taken(dodhi.id, 38), taken(h.id, 5), taken(ali.id, 4)],
  });
  assert.deepEqual([row(h.id), row(ali.id)], before);
  assert.equal(r.updated, 1);
  const fixed = row(dodhi.id)!;
  assert.equal(fixed.litres, 38);
  assert.equal(fixed.recorded_by, 'second');
  assert.equal(fixed.observed_by, 'Bilal', 'nobody said it was handed over by someone else');
  assert.equal(fixed.occurred_time, '06:30');
  db.close();
});

test('who handed over changes when a name is given, and clears only on an explicit null', () => {
  const { db, day, taken, row, dodhi, home: h, ali } = savedMorning();
  const again = (observed_by: string | null) =>
    saveDispatchSession(db, {
      ...day, observed_by, provenance: PROV,
      entries: [taken(dodhi.id, 40), taken(h.id, 5), taken(ali.id, 4)],
    });
  again('Nadia');
  assert.equal(row(ali.id)!.observed_by, 'Nadia');
  assert.equal(row(h.id)!.note, 'for guests');
  again(null);
  assert.equal(row(ali.id)!.observed_by, null);
  db.close();
});

test('CORRECTING LITRES DOES NOT RE-PRICE: the row keeps the rate it was sold at', () => {
  const { db, day, taken, row, dodhi, home: h, ali } = savedMorning();
  for (const d of [dodhi, ali]) {
    setPrice(db, { destination_id: d.id, effective_from: '2026-01-01', price_minor: 760_000, price_unit_litres: 40, recorded_by: 'adnan' });
  }
  saveDispatchSession(db, { ...day, provenance: PROV, entries: [taken(dodhi.id, 38), taken(h.id, 5), taken(ali.id, 4)] });
  assert.equal(row(dodhi.id)!.price_minor, RS_7000_PER_40L);
  assert.equal(row(ali.id)!.price_minor, RS_9000_PER_40L);
  db.close();
});

test('a row that was "nothing taken" captures the rate in force when milk is recorded on it', () => {
  const { db, dodhi, home: h } = farm();
  const day = { occurred_on: '2026-02-01', session: 'morning' as const, provenance: PROV };
  const atHome = { destination_id: h.id, status: 'taken' as const, litres: 5 };
  saveDispatchSession(db, { ...day, entries: [{ destination_id: dodhi.id, status: 'none' }, atHome] });
  const r = saveDispatchSession(db, { ...day, entries: [{ destination_id: dodhi.id, status: 'taken', litres: 40 }, atHome] });
  assert.equal(r.amount_minor, RS_7000_PER_40L);
  db.close();
});

test('a saved extra who did not come after all is removed with the same save', () => {
  const { db, day, taken, row, dodhi, home: h, ali } = savedMorning();
  const r = saveDispatchSession(db, {
    ...day, provenance: PROV, entries: [taken(dodhi.id, 40), taken(h.id, 5)], removed: [ali.id],
  });
  assert.equal(row(ali.id), undefined);
  assert.equal(r.removed, 1);
  assert.equal(statement(db, ali.id)!.billed_minor, 0);
  db.close();
});

test('an expected buyer cannot be removed, nor anyone both answered and removed', () => {
  const { db, day, taken, row, dodhi, home: h, ali } = savedMorning();
  const save = (entries: DispatchEntryInput[], removed: string[]) =>
    code(() => saveDispatchSession(db, { ...day, provenance: PROV, entries, removed }));
  assert.equal(save([taken(h.id, 5)], [dodhi.id]), 'untouched_standing_destination');
  assert.equal(save([taken(dodhi.id, 40), taken(h.id, 5), taken(ali.id, 4)], [ali.id]), 'invalid_payload');
  assert.equal(row(dodhi.id)!.litres, 40);
  db.close();
});

test('the same destination twice in one payload is refused', () => {
  const { db, dodhi } = farm();
  assert.equal(
    code(() =>
      saveDispatchSession(db, {
        occurred_on: '2026-02-01', session: 'morning',
        entries: [
          { destination_id: dodhi.id, status: 'taken', litres: 40 },
          { destination_id: dodhi.id, status: 'taken', litres: 12 },
          ...home(db),
        ],
        provenance: PROV,
      }),
    ),
    'invalid_payload',
  );
  db.close();
});

test('a whole session is deletable -- the wrong-date repair path', () => {
  const { db, dodhi } = farm();
  saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'morning',
    entries: [{ destination_id: dodhi.id, status: 'taken', litres: 40 }, ...home(db)],
    provenance: PROV,
  });
  assert.equal(deleteDispatches(db, { occurred_on: '2026-02-01', session: 'morning' }), 2);
  assert.equal(deleteDispatches(db, { occurred_on: '2026-02-01', session: 'evening' }), 0);
  db.close();
});

test('the sheet SPLITS standing from occasional and derives both', () => {
  const { db, dodhi } = farm();
  const sheet = dispatchSheet(db, { occurred_on: '2026-02-01', session: 'morning' });
  assert.deepEqual(
    sheet.standing.map((r) => r.name).sort(),
    ['Bashir (dodhi)', 'Home'],
  );
  assert.deepEqual(
    sheet.occasional.map((r) => r.name).sort(),
    ['Ali (next door)', 'Bibi (corner house)'],
  );
  assert.equal(sheet.standing.find((r) => r.name === 'Home')!.price, null);
  assert.equal(
    sheet.standing.find((r) => r.destination_id === dodhi.id)!.price!.price_minor,
    RS_7000_PER_40L,
  );
  db.close();
});

test('the sheet shows the SAME session yesterday, never this morning', () => {
  const { db, dodhi } = farm();
  saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'evening',
    entries: [{ destination_id: dodhi.id, status: 'taken', litres: 31 }, ...home(db)],
    provenance: PROV,
  });
  saveDispatchSession(db, {
    occurred_on: '2026-02-02', session: 'morning',
    entries: [{ destination_id: dodhi.id, status: 'taken', litres: 44 }, ...home(db)],
    provenance: PROV,
  });
  const sheet = dispatchSheet(db, { occurred_on: '2026-02-02', session: 'evening' });
  const row = sheet.standing.find((r) => r.destination_id === dodhi.id)!;
  assert.deepEqual(sheet.previous_session, { occurred_on: '2026-02-01', session: 'evening' });
  assert.equal(row.previous!.litres, 31, 'yesterday EVENING, not this morning');
  db.close();
});

test('previousSession crosses a month boundary correctly', () => {
  assert.deepEqual(previousSession('2026-03-01', 'morning'), {
    occurred_on: '2026-02-28',
    session: 'morning',
  });
});

test('a destination closed before the date is off the sheet entirely', () => {
  const { db, ali } = farm();
  updateDestination(db, ali.id, { ended_on: '2026-01-15', recorded_by: 'adnan' });
  const sheet = dispatchSheet(db, { occurred_on: '2026-02-01', session: 'morning' });
  assert.ok(!sheet.occasional.some((r) => r.destination_id === ali.id));
  // ...but still on a sheet from while he was buying.
  const earlier = dispatchSheet(db, { occurred_on: '2026-01-10', session: 'morning' });
  assert.ok(earlier.occasional.some((r) => r.destination_id === ali.id));
  db.close();
});

// ---------------------------------------------------------------------------
// Production, and the reason the gap is not a percentage
// ---------------------------------------------------------------------------

test('sessionProduction never sums measured with not-measured', () => {
  const milkings = [
    { animal_id: 'BD-0001', occurred_on: '2026-02-01', session: 'morning', status: 'measured', yield_litres: 10 },
    { animal_id: 'BD-0002', occurred_on: '2026-02-01', session: 'morning', status: 'milked_not_measured', yield_litres: null },
    { animal_id: 'BD-0003', occurred_on: '2026-02-01', session: 'morning', status: 'not_milked', yield_litres: null },
    { animal_id: 'BD-0001', occurred_on: '2026-02-01', session: 'evening', status: 'measured', yield_litres: 8 },
  ] as never[];
  const lactations = [
    { animal_id: 'BD-0001', started_on: '2026-01-01', ended_on: null, end_reason: null },
    { animal_id: 'BD-0002', started_on: '2026-01-01', ended_on: null, end_reason: null },
    { animal_id: 'BD-0003', started_on: '2026-01-01', ended_on: null, end_reason: null },
    { animal_id: 'BD-0004', started_on: '2026-01-01', ended_on: null, end_reason: null },
  ] as never[];

  const p = sessionProduction(milkings, lactations, '2026-02-01', 'morning');
  assert.equal(p.measured_litres, 10, 'the two unmeasured rows contribute NOTHING');
  assert.equal(p.not_measured, 1);
  assert.equal(p.not_milked, 1);
  assert.equal(p.expected, 4, 'four animals were in milk');
  assert.equal(p.recorded, 3, 'one has no row at all');
});

test('the sheet carries this session production, so the gap is visible at entry', () => {
  const { db, dodhi } = farm();
  const sheet = dispatchSheet(db, { occurred_on: '2026-02-01', session: 'morning' });
  assert.equal(sheet.produced.measured_litres, 0);
  assert.equal(sheet.produced.expected, 0, 'an empty registry -- the sales half stands alone');
  assert.ok(dodhi);
  db.close();
});

// ---------------------------------------------------------------------------
// The ledger
// ---------------------------------------------------------------------------

test('balance is billed minus paid, and partial payment is an ordinary state', () => {
  const { db, dodhi } = farm();
  for (const day of ['2026-02-01', '2026-02-02', '2026-02-03']) {
    saveDispatchSession(db, {
      occurred_on: day, session: 'morning',
      entries: [{ destination_id: dodhi.id, status: 'taken', litres: 40 }, ...home(db)],
      provenance: PROV,
    });
  }
  assert.equal(statement(db, dodhi.id)!.billed_minor, 3 * RS_7000_PER_40L);

  // He pays part of it -- against no row in particular, which the demo `paid`
  // boolean cannot express at all.
  recordPayment(db, {
    destination_id: dodhi.id, occurred_on: '2026-02-28',
    amount_minor: 1_500_000, method: 'cash', recorded_by: 'adnan',
  });
  assert.equal(statement(db, dodhi.id)!.balance_minor, 2_100_000 - 1_500_000);
  assert.equal(formatMinor(statement(db, dodhi.id)!.balance_minor), 'Rs 6,000.00');
  db.close();
});

test('paying ahead puts a buyer in credit, with no special case', () => {
  const { db, dodhi } = farm();
  recordPayment(db, {
    destination_id: dodhi.id, occurred_on: '2026-02-01',
    amount_minor: 500_000, method: 'bank', reference: 'transfer 991', recorded_by: 'adnan',
  });
  assert.equal(statement(db, dodhi.id)!.balance_minor, -500_000);
  assert.equal(formatMinor(-500_000), '-Rs 5,000.00');
  db.close();
});

test('only an adjustment may be signed, and it must say why', () => {
  const { db, dodhi } = farm();
  const pay = (over: Record<string, unknown>) =>
    recordPayment(db, {
      destination_id: dodhi.id, occurred_on: '2026-02-28',
      amount_minor: 100, method: 'cash', recorded_by: 'adnan', ...over,
    } as never);

  assert.equal(code(() => pay({ amount_minor: -100 })), 'invalid_payload');
  assert.equal(code(() => pay({ amount_minor: 0 })), 'invalid_payload');
  assert.equal(code(() => pay({ method: 'adjustment', amount_minor: -100 })), 'invalid_payload');
  assert.equal(
    code(() => pay({ method: 'adjustment', amount_minor: 0, note: 'nothing' })),
    'invalid_payload',
  );
  const ok = pay({ method: 'adjustment', amount_minor: -2_500, note: 'rounded off at settlement' });
  assert.equal(ok.amount_minor, -2_500);
  db.close();
});

test('the statement groups by month with a running closing balance', () => {
  const { db, dodhi } = farm();
  const sell = (on: string, litres: number) =>
    saveDispatchSession(db, {
      occurred_on: on, session: 'morning',
      entries: [{ destination_id: dodhi.id, status: 'taken', litres }, ...home(db)],
      provenance: PROV,
    });
  sell('2026-02-01', 40);
  sell('2026-02-02', 40);
  recordPayment(db, {
    destination_id: dodhi.id, occurred_on: '2026-02-28',
    amount_minor: RS_7000_PER_40L, method: 'cash', recorded_by: 'adnan',
  });
  sell('2026-03-01', 40);

  const s = statement(db, dodhi.id)!;
  assert.deepEqual(s.months.map((m) => m.month), ['2026-02', '2026-03']);

  const feb = s.months[0];
  assert.equal(feb.litres, 80);
  assert.equal(feb.billed_minor, 2 * RS_7000_PER_40L);
  assert.equal(feb.paid_minor, RS_7000_PER_40L);
  assert.equal(feb.closing_minor, RS_7000_PER_40L, 'one lot carried forward');

  const mar = s.months[1];
  assert.equal(mar.closing_minor, 2 * RS_7000_PER_40L, 'the balance RUNS, it does not reset');
  assert.equal(s.balance_minor, mar.closing_minor);
  db.close();
});

test('the statement shows the rate as agreed, per row, and never a per-litre one', () => {
  const { db, dodhi } = farm();
  saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'morning',
    entries: [{ destination_id: dodhi.id, status: 'taken', litres: 40 }, ...home(db)],
    provenance: PROV,
  });
  const row = statement(db, dodhi.id)!.months[0].dispatches[0];
  assert.equal(row.price_minor, RS_7000_PER_40L);
  assert.equal(row.price_unit_litres, 40);
  db.close();
});

test('balances() excludes home rather than showing it as settled', () => {
  const { db, home: h } = farm();
  const rows = balances(db);
  assert.ok(!rows.some((r) => r.destination_id === h.id), 'a zero next to home would read as settled');
  assert.equal(rows.length, 3, 'the dodhi and the two households');
  db.close();
});

test('balanceMinor is pure and takes rows, so the invariants can use it', () => {
  assert.equal(balanceMinor([], []), 0);
});

test('destinationList reports the price in force on the as-of date', () => {
  const { db, dodhi } = farm();
  setPrice(db, {
    destination_id: dodhi.id, effective_from: '2026-04-01',
    price_minor: RS_9000_PER_40L, price_unit_litres: 40, recorded_by: 'adnan',
  });
  const feb = destinationList(db, '2026-02-01').find((d) => d.id === dodhi.id)!;
  assert.equal(feb.price!.price_minor, RS_7000_PER_40L);
  const may = destinationList(db, '2026-05-01').find((d) => d.id === dodhi.id)!;
  assert.equal(may.price!.price_minor, RS_9000_PER_40L);
  db.close();
});

test('getDestination returns null for an unknown id rather than throwing', () => {
  const { db } = farm();
  assert.equal(getDestination(db, 'dst_nope'), null);
  db.close();
});

// ---------------------------------------------------------------------------
// Reconciliation -- and the percentage it refuses to compute
// ---------------------------------------------------------------------------

const DEST = (id: string, name: string, billable: boolean, standing: boolean) =>
  ({
    id, name, kind: billable ? 'dodhi' : 'home', billable, standing, contact: null,
    started_on: '2026-01-01', ended_on: null, note: null, recorded_by: 'a', recorded_at: 't',
  }) as never;

const MILK = (animal: string, status: string, litres: number | null) =>
  ({
    id: `mlk_${animal}_${status}`, animal_id: animal, occurred_on: '2026-02-01',
    session: 'morning', status, yield_litres: litres, reason: null, occurred_time: null,
    observed_by: null, recorded_by: 'a', recorded_at: 't', source_form: 'direct_entry', note: null,
  }) as never;

const LACT = (animal: string) =>
  ({ id: `lact_${animal}`, animal_id: animal, started_on: '2026-01-01', ended_on: null,
     end_reason: null }) as never;

const DISP = (id: string, dest: string, litres: number, price: number | null) =>
  ({
    id, destination_id: dest, occurred_on: '2026-02-01', session: 'morning', status: 'taken',
    litres, price_minor: price, price_unit_litres: price === null ? null : 40, reason: null,
    occurred_time: null, observed_by: null, recorded_by: 'a', recorded_at: 't',
    source_form: 'direct_entry', note: null,
  }) as never;

test('with everything measured, the gap IS a percentage', () => {
  const r = reconcile(
    [MILK('BD-0001', 'measured', 30), MILK('BD-0002', 'measured', 20)],
    [LACT('BD-0001'), LACT('BD-0002')],
    [DISP('dsp_1', 'dst_dodhi', 40, 700_000), DISP('dsp_2', 'dst_home', 5, null)],
    [DEST('dst_dodhi', 'Bashir', true, true), DEST('dst_home', 'Home', false, true)],
    [],
    '2026-02-01',
    '2026-02-01',
    '2026-01-31',
  );
  assert.equal(r.produced_measured, 50);
  assert.equal(r.dispatched_sold, 40);
  assert.equal(r.dispatched_home, 5, 'home use is its OWN term, not part of the gap');
  assert.equal(r.dispatched_total, 45);
  assert.equal(r.gap_litres, 5);
  assert.equal(r.gap_pct, 10);
  assert.equal(r.gap_pct_withheld_because, null);
});

test('ONE UNWEIGHED MILKING WITHHOLDS THE PERCENTAGE ENTIRELY', () => {
  // The escalation past caveat-as-a-field. A caveat can be dropped by whoever
  // quotes the number; a null cannot be quoted at all.
  const r = reconcile(
    [MILK('BD-0001', 'measured', 30), MILK('BD-0002', 'milked_not_measured', null)],
    [LACT('BD-0001'), LACT('BD-0002')],
    [DISP('dsp_1', 'dst_dodhi', 40, 700_000)],
    [DEST('dst_dodhi', 'Bashir', true, true)],
    [],
    '2026-02-01',
    '2026-02-01',
    '2026-01-31',
  );
  assert.equal(r.not_measured_rows, 1);
  assert.equal(r.gap_pct, null, 'production is a LOWER BOUND, so a percentage of it is false');
  assert.match(r.gap_pct_withheld_because!, /lower bound/);
  assert.equal(r.gap_litres, -10, 'and the gap is negative, which is normal, not an alarm');
});

test('an animal in milk with no row at all also withholds it', () => {
  const r = reconcile(
    [MILK('BD-0001', 'measured', 30)],
    [LACT('BD-0001'), LACT('BD-0002')], // BD-0002 was in milk and has no row
    [DISP('dsp_1', 'dst_dodhi', 40, 700_000)],
    [DEST('dst_dodhi', 'Bashir', true, true)],
    [],
    '2026-02-01',
    '2026-02-01',
    '2026-01-31',
  );
  assert.equal(r.expected_milking_rows, 2);
  assert.equal(r.missing_milking_rows, 1);
  assert.equal(r.gap_pct, null);
});

test('not_milked does NOT withhold the percentage -- it is a real zero, not missing data', () => {
  // The distinction REGISTRY_MILKING §4 exists for, showing up in the one place
  // it changes an answer.
  const r = reconcile(
    [MILK('BD-0001', 'measured', 30), MILK('BD-0002', 'not_milked', null)],
    [LACT('BD-0001'), LACT('BD-0002')],
    [DISP('dsp_1', 'dst_dodhi', 30, 700_000)],
    [DEST('dst_dodhi', 'Bashir', true, true)],
    [],
    '2026-02-01',
    '2026-02-01',
    '2026-01-31',
  );
  assert.equal(r.not_milked_rows, 1);
  assert.equal(r.gap_pct, 0, 'nothing is missing, so the number is sayable');
  assert.equal(r.gap_pct_withheld_because, null);
});

test('an off-schedule price is REPORTED, never treated as a violation', () => {
  // A deliberate discount and a stale default look identical from here, so this
  // is a list to read.
  const prices = [
    { id: 'prc_1', destination_id: 'dst_dodhi', effective_from: '2026-01-01',
      price_minor: 700_000, price_unit_litres: 40, recorded_by: 'a', recorded_at: 't', note: null },
  ];
  const r = reconcile(
    [MILK('BD-0001', 'measured', 40)],
    [LACT('BD-0001')],
    [DISP('dsp_1', 'dst_dodhi', 40, 650_000)],
    [DEST('dst_dodhi', 'Bashir', true, true)],
    prices,
    '2026-02-01',
    '2026-02-01',
    '2026-01-31',
  );
  assert.equal(r.off_schedule.length, 1);
  assert.deepEqual(
    { c: r.off_schedule[0].captured_minor, a: r.off_schedule[0].agreed_minor },
    { c: 650_000, a: 700_000 },
  );
});

test('session completeness counts STANDING destinations only', () => {
  const r = reconcile(
    [],
    [],
    [DISP('dsp_1', 'dst_dodhi', 40, 700_000)], // home is standing and missing
    [DEST('dst_dodhi', 'Bashir', true, true), DEST('dst_home', 'Home', false, true)],
    [],
    '2026-02-01',
    '2026-02-01',
    '2026-01-31',
  );
  assert.equal(r.sessions, 1);
  assert.equal(r.complete_sessions, 0);
  assert.deepEqual(r.incomplete[0], {
    occurred_on: '2026-02-01', session: 'morning',
    expected_standing: 2, recorded_standing: 1, missing: ['Home'],
  });
});

test('the interpretation travels WITH the numbers, as a field', () => {
  const r = reconcile([], [], [], [], [], '2026-02-01', '2026-02-01', '2026-01-31');
  assert.match(r.interpretation, /NEGATIVE GAP IS NORMAL/);
  assert.match(r.interpretation, /unrecorded household/);
  assert.equal(r.gap_pct, null, 'no production means no denominator');
});

// ---------------------------------------------------------------------------
// A buyer who comes to one session only
// ---------------------------------------------------------------------------

/** farm(), plus one household that is expected in the morning and never in the evening. */
function morningFarm() {
  const f = farm();
  const imran = addDestination(f.db, {
    name: 'Imran (mornings)', kind: 'household', standing: true, standing_session: 'morning',
    started_on: '2026-01-01', recorded_by: 'adnan',
  });
  setPrice(f.db, {
    destination_id: imran.id, effective_from: '2026-01-01',
    price_minor: RS_9000_PER_40L, price_unit_litres: 40, recorded_by: 'adnan',
  });
  const regulars = [
    { destination_id: f.dodhi.id, status: 'taken' as const, litres: 40 },
    { destination_id: f.home.id, status: 'taken' as const, litres: 2 },
  ];
  return { ...f, imran, regulars };
}

test('expectedIn: every session, one session, or never', () => {
  const both = { standing: true, standing_session: null };
  const morning = { standing: true, standing_session: 'morning' as const };
  const never = { standing: false, standing_session: null };
  assert.deepEqual(
    [both, morning, never].map((d) => [expectedIn(d, 'morning'), expectedIn(d, 'evening')]),
    [[true, true], [true, false], [false, false]],
  );
});

test('a morning-only buyer is required in the morning and only OFFERED in the evening', () => {
  const { db, imran } = morningFarm();
  const morning = dispatchSheet(db, { occurred_on: '2026-02-01', session: 'morning' });
  const evening = dispatchSheet(db, { occurred_on: '2026-02-01', session: 'evening' });
  const has = (rows: { destination_id: string }[]) => rows.some((r) => r.destination_id === imran.id);
  assert.deepEqual([has(morning.standing), has(morning.occasional)], [true, false]);
  assert.deepEqual([has(evening.standing), has(evening.occasional)], [false, true]);
  assert.equal(evening.occasional.find((r) => r.destination_id === imran.id)!.standing, false);
  db.close();
});

test('the save demands a morning-only buyer in the morning and not in the evening', () => {
  const { db, regulars } = morningFarm();
  assert.throws(
    () => saveDispatchSession(db, {
      occurred_on: '2026-02-01', session: 'morning', entries: regulars, provenance: PROV,
    }),
    (e: unknown) =>
      isRegistryError(e) && e.code === 'untouched_standing_destination' &&
      /Imran \(mornings\) is expected on the morning sheet/.test(e.message),
  );
  const evening = saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'evening', entries: regulars, provenance: PROV,
  });
  assert.equal(evening.written, 2);
  db.close();
});

test('a one-off evening sale to a morning-only buyer is saved and billed', () => {
  const { db, imran, regulars } = morningFarm();
  saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'evening',
    entries: [...regulars, { destination_id: imran.id, status: 'taken', litres: 4 }],
    provenance: PROV,
  });
  assert.equal(balances(db).find((b) => b.destination_id === imran.id)!.balance_minor, 90_000);
  db.close();
});

test('the evening with only one-session morning buyers can still save an occasional sale', () => {
  const db = new Database(':memory:');
  applyRegistrySchema(db);
  const imran = addDestination(db, {
    name: 'Imran', kind: 'household', billable: false, standing: true, standing_session: 'morning',
    started_on: '2026-01-01', recorded_by: 'adnan',
  });
  assert.equal(dispatchSheet(db, { occurred_on: '2026-02-01', session: 'evening' }).standing.length, 0);
  const saved = saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'evening',
    entries: [{ destination_id: imran.id, status: 'taken', litres: 1 }], provenance: PROV,
  });
  assert.equal(saved.written, 1);
  db.close();
});

test('a session needs a buyer who is expected, and has to be a real session', () => {
  const { db, ali } = farm();
  const add = (standing: boolean, session: unknown) => () =>
    addDestination(db, {
      name: 'X', kind: 'household', standing, standing_session: session as never,
      started_on: '2026-01-01', recorded_by: 'adnan',
    });
  assert.equal(code(add(false, 'morning')), 'invalid_payload');
  assert.equal(code(add(true, 'noon')), 'invalid_payload');
  assert.equal(
    code(() => updateDestination(db, ali.id, { standing_session: 'evening', recorded_by: 'adnan' })),
    'invalid_payload',
    'ali is only there when he comes, so a session alone is not enough',
  );
  db.close();
});

test('the sheet setting can be changed, and turning it off clears the session', () => {
  const { db, ali } = farm();
  assert.equal(ali.standing_session, null, 'omitted means no single session');
  const evening = updateDestination(db, ali.id, {
    standing: true, standing_session: 'evening', recorded_by: 'adnan',
  });
  assert.deepEqual([evening.standing, evening.standing_session], [true, 'evening']);
  const renamed = updateDestination(db, ali.id, { name: 'Ali', recorded_by: 'adnan' });
  assert.equal(renamed.standing_session, 'evening', 'an unrelated edit leaves it alone');
  const off = updateDestination(db, ali.id, { standing: false, recorded_by: 'adnan' });
  assert.deepEqual([off.standing, off.standing_session], [false, null]);
  assert.deepEqual(getDestination(db, ali.id), off);
  db.close();
});

test('reconciliation expects a morning-only buyer in mornings, and a one-off fills no gap', () => {
  const { db, dodhi, home: house, imran, regulars } = morningFarm();
  saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'morning',
    entries: [...regulars, { destination_id: imran.id, status: 'none' }], provenance: PROV,
  });
  saveDispatchSession(db, {
    occurred_on: '2026-02-01', session: 'evening',
    entries: [...regulars, { destination_id: imran.id, status: 'taken', litres: 1 }], provenance: PROV,
  });
  const read = () => reconcileRange(db, '2026-02-01', '2026-02-01', '2026-01-31');
  assert.deepEqual([read().sessions, read().complete_sessions], [2, 2]);
  // Take the house off the evening: imran's one-off must not stand in for it.
  db.prepare(`DELETE FROM registry_dispatches WHERE destination_id = ? AND session = 'evening'`).run(house.id);
  assert.deepEqual(read().incomplete, [
    { occurred_on: '2026-02-01', session: 'evening', expected_standing: 2, recorded_standing: 1, missing: ['Home'] },
  ]);
  assert.ok(dodhi);
  db.close();
});

test('a session nobody ever entered is unanswered, not absent', () => {
  // Counting only sessions with a row made a skipped evening invisible, and
  // /check then said nothing was waiting.
  const { db, regulars, imran } = morningFarm();
  const save = (occurred_on: string, session: 'morning' | 'evening') =>
    saveDispatchSession(db, {
      occurred_on, session,
      entries: session === 'morning'
        ? [...regulars, { destination_id: imran.id, status: 'none' }]
        : regulars,
      provenance: PROV,
    });
  save('2026-02-01', 'morning'); save('2026-02-01', 'evening');
  save('2026-02-02', 'morning'); // the evening was never entered
  save('2026-02-03', 'morning'); // today: the evening is not due yet
  const r = reconcileRange(db, '2026-02-01', '2026-02-03', '2026-02-02');
  assert.deepEqual(r.incomplete, [
    { occurred_on: '2026-02-02', session: 'evening', expected_standing: 2, recorded_standing: 0, missing: ['Bashir (dodhi)', 'Home'] },
  ]);
  assert.deepEqual([r.sessions, r.complete_sessions], [5, 4]);
  db.close();
});

test('a never-entered session is only owed while a regular buyer is expected in it', () => {
  // Bashir starts on the 2nd and comes in the mornings; he leaves on the 3rd.
  const bashir = {
    ...(DEST('dst_dodhi', 'Bashir', true, true) as object),
    standing_session: 'morning', started_on: '2026-02-02', ended_on: '2026-02-03',
  } as never;
  const r = reconcile([], [], [], [bashir], [], '2026-02-01', '2026-02-05', '2026-02-05');
  assert.deepEqual(r.incomplete.map((s) => [s.occurred_on, s.session]), [
    ['2026-02-03', 'morning'], ['2026-02-02', 'morning'],
  ]);
  // No regular buyer: nobody is owed an answer on any day.
  const none = reconcile([], [], [], [DEST('dst_ali', 'Ali', true, false)], [], '2026-02-01', '2026-02-05', '2026-02-05');
  assert.equal(none.sessions, 0);
});

test('the day board expects a morning-only buyer in the morning tile only', () => {
  const { db } = morningFarm();
  assert.deepEqual(dayBoard(db, '2026-02-01').dispatch.map((d) => [d.session, d.expected]), [
    ['morning', 3], ['evening', 2],
  ]);
  db.close();
});

test('the day board names the dispatch sessions still owed from earlier days, never its own day', () => {
  const { db, regulars, imran } = morningFarm();
  const save = (occurred_on: string, session: 'morning' | 'evening') =>
    saveDispatchSession(db, {
      occurred_on, session,
      entries: session === 'morning' ? [...regulars, { destination_id: imran.id, status: 'none' }] : regulars,
      provenance: PROV,
    });
  // Buyers start on 1 January; everything up to 1 February is answered.
  for (let on = '2026-01-01'; on <= '2026-02-01'; on = addDays(on, 1)) { save(on, 'morning'); save(on, 'evening'); }
  save('2026-02-02', 'morning'); // the evening was never entered
  const { earlier, dispatch } = dayBoard(db, '2026-02-03');
  assert.deepEqual(earlier.dispatch, [
    { occurred_on: '2026-02-02', session: 'evening', expected_standing: 2, recorded_standing: 0, missing: ['Bashir (dodhi)', 'Home'] },
  ]);
  assert.equal(earlier.dispatch_total, 1);
  assert.deepEqual(dispatch.map((d) => d.recorded), [0, 0], 'the day itself is told by its own sessions');
  // Opened on the 9th while it is really the 4th: the 4th and later are not owed yet.
  assert.deepEqual(dayBoard(db, '2026-02-09', '2026-02-03').earlier.dispatch.map((s) => `${s.occurred_on} ${s.session}`), [
    '2026-02-03 evening', '2026-02-03 morning', '2026-02-02 evening',
  ]);
  db.close();
});

test('the day board looks back a month, and counts what it does not list', () => {
  const { db } = morningFarm();
  const { earlier } = dayBoard(db, '2026-03-15');
  assert.equal(earlier.from_on, '2026-02-13');
  assert.equal(earlier.dispatch_total, 60, 'thirty days of two sessions');
  assert.equal(earlier.dispatch.length, RECENT_INCOMPLETE);
  db.close();
});

test('the last-paid date is the last money received, never an opening balance', () => {
  const { db, dodhi } = farm();
  const paid = () => balances(db).find((b) => b.destination_id === dodhi.id)!.last_paid_on;
  recordPayment(db, {
    destination_id: dodhi.id, occurred_on: '2026-03-01', amount_minor: -500_000,
    method: 'adjustment', note: 'opening balance', recorded_by: 'adnan',
  });
  assert.equal(paid(), null, 'an adjustment is not a payment');
  recordPayment(db, { destination_id: dodhi.id, occurred_on: '2026-02-10', amount_minor: 100_000, method: 'cash', recorded_by: 'adnan' });
  recordPayment(db, { destination_id: dodhi.id, occurred_on: '2026-02-04', amount_minor: 100_000, method: 'bank', recorded_by: 'adnan' });
  assert.equal(paid(), '2026-02-10');
  db.close();
});

test('today is never a finished day, and an earlier check stops at its own date', () => {
  assert.equal(finishedThrough('2026-02-03', '2026-02-03'), '2026-02-02');
  assert.equal(finishedThrough('2026-02-09', '2026-02-03'), '2026-02-02');
  assert.equal(finishedThrough('2026-01-20', '2026-02-03'), '2026-01-20');
});
