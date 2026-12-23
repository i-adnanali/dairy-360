import { agreedCash, formatMinor } from './money';
import type { LabourReportLine } from '@dairy/shared';
export type { LabourReportLine } from '@dairy/shared';
// Animal registry -- invariant checks, PURE (decision doc §10).
//
// Snapshot in, violations out. No `../db`, no clock, no filesystem, so the same
// functions serve two callers with different data:
//
//   - registry.invariants.test.ts, against `:memory:` fixtures, in CI, on every
//     push. Proves the LOGIC, including that each check fires on a deliberately
//     corrupted fixture.
//   - `npm run verify:registry`, against the live dairy.db. Proves the DATA,
//     which CI will never have.
//
// Picking one caller would have been wrong: the invariants must run against
// real data, and the projection logic must run in CI.
//
// Invariants 0 and 1 (idempotence, rebuild fidelity) are NOT here: they require
// running a rebuild, so they live in the two callers, which have a database.
// Invariant 13 is a source-level check and takes source text as a parameter to
// stay pure.

import { REGISTRY_TABLES } from './schema';
import {
  canonicalOrder,
  effectiveEvents,
  findOrigin,
  projectAnimal,
  supersededIds,
} from './project';
import { lactationIdFor } from './events';
import { breedingPrecisionAllowed } from './breeding';
import { lactationCovering } from './milking';
import { activeOn, priceInForce } from './destinations';
import { rangesOverlap, termInForce } from './payroll';
import { formatSerial, SERIAL_PREFIX } from './events';
import { BREEDING_EVENT_TYPES } from './types';
import type {
  BreedingEventType,
  DatePrecision,
  DestinationPriceRow,
  PayTermRow,
  LactationRow,
  RegistryEvent,
  RegistrySnapshot,
} from './types';

/**
 * Where a violation can be fixed, as data -- never read back out of `detail`.
 * /check links an animal to its page and a milking or dispatch row to its
 * sheet; anything else has no target and says so.
 */
export type ViolationTarget =
  | { kind: 'animal'; id: string }
  | { kind: 'milking' | 'dispatch'; on: string; session: string };

export interface Violation {
  /** Invariant number from decision doc §10, for cross-referencing. */
  invariant: number;
  name: string;
  detail: string;
  target?: ViolationTarget;
}

const v = (invariant: number, name: string, detail: string, target?: ViolationTarget): Violation =>
  target ? { invariant, name, detail, target } : { invariant, name, detail };

/** Group events by animal, preserving canonical order. */
function byAnimal(events: RegistryEvent[]): Map<string, RegistryEvent[]> {
  const out = new Map<string, RegistryEvent[]>();
  for (const e of canonicalOrder(events)) {
    const list = out.get(e.animal_id);
    if (list) list.push(e);
    else out.set(e.animal_id, [e]);
  }
  return out;
}

/**
 * Compare two dates allowing for precision: at `month` precision only the month
 * is meaningful, at `year` only the year, and `estimated` is not comparable at
 * all. Returns true when `a` is definitely before `b`.
 *
 * This is what "allowing for precision" in invariants 4 and 5 means: a
 * month-precision event stored on the 1st must not be flagged as "before" an
 * origin dated the 14th of the same month, because the day was never known.
 */
export function definitelyBefore(
  a: { on: string; precision: DatePrecision },
  b: { on: string; precision: DatePrecision },
): boolean {
  if (a.precision === 'estimated' || b.precision === 'estimated') return false;
  const coarsest = (p: DatePrecision, q: DatePrecision): 'day' | 'month' | 'year' => {
    if (p === 'year' || q === 'year') return 'year';
    if (p === 'month' || q === 'month') return 'month';
    return 'day';
  };
  const grain = coarsest(a.precision, b.precision);
  const cut = grain === 'year' ? 4 : grain === 'month' ? 7 : 10;
  return a.on.slice(0, cut) < b.on.slice(0, cut);
}

/**
 * The ONE supersession that may change an event's type: a `birth` replacing an
 * `acquired` origin.
 *
 * This is the backfill reconciliation case. Pass one enters an animal as
 * `acquired`; pass two records its dam's calving and discovers it was born on
 * the farm. The origin event is exactly the thing being corrected, so the
 * correction has to change its type -- and every other projection consequence
 * follows correctly, because effectiveEvents() removes the superseded
 * `acquired` before findOrigin() ever sees it.
 *
 * The REVERSE (`acquired` superseding a `birth`) is deliberately NOT allowed. A
 * birth event is referenced by a calving on the dam; superseding it away would
 * leave that calving naming a calf with no birth event, which invariant 6
 * rejects and which no further event could repair. If an animal really was
 * bought rather than born, the calving that claims it is the thing that is
 * wrong, and that is a different (unbuilt) correction.
 */
function isOriginPromotion(newType: string, oldType: string): boolean {
  return newType === 'birth' && oldType === 'acquired';
}

// ---------------------------------------------------------------------------
// 3. Exactly one origin event per animal
// ---------------------------------------------------------------------------

function checkOrigin(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  const events = byAnimal(effectiveEvents(s.events));
  for (const a of s.animals) {
    const mine = events.get(a.id) ?? [];
    const origins = mine.filter((e) => e.type === 'birth' || e.type === 'acquired');
    if (origins.length === 0) {
      out.push(
        v(3, 'one-origin-event', `animal ${a.id} has no birth or acquired event`, { kind: 'animal', id: a.id }),
      );
    } else if (origins.length > 1) {
      out.push(
        v(
          3,
          'one-origin-event',
          `animal ${a.id} has ${origins.length} origin events: ` +
            origins.map((e) => `${e.type}@${e.occurred_on}(${e.id})`).join(', '), { kind: 'animal', id: a.id }),
      );
    }
  }
  // An event whose animal does not exist at all.
  const known = new Set(s.animals.map((a) => a.id));
  for (const e of s.events) {
    if (!known.has(e.animal_id)) {
      out.push(
        v(3, 'one-origin-event', `event ${e.id} references unknown animal ${e.animal_id}`, { kind: 'animal', id: e.animal_id }),
      );
    }
  }

  // registry_animals.origin must agree with the effective origin EVENT type.
  //
  // This is the one column in the schema that is derivable from the log but is
  // NOT written by the rebuild -- it lives on the identity table, so it can
  // drift. It became drift-prone the moment link mode made origin correctable:
  // promoting an animal from `acquired` to `born_on_farm` writes a superseding
  // birth event AND updates this column, and those two writes could come apart.
  // Checking the agreement is cheaper than migrating the column into a
  // projection, and it fails loudly if they ever do.
  for (const a of s.animals) {
    const mine = events.get(a.id) ?? [];
    const origin = mine.find((e) => e.type === 'birth' || e.type === 'acquired');
    if (!origin) continue; // already reported above
    const expected = origin.type === 'birth' ? 'born_on_farm' : 'acquired';
    if (a.origin !== expected) {
      out.push(
        v(
          3,
          'one-origin-event',
          `animal ${a.id}: registry_animals.origin='${a.origin}' but its effective origin ` +
            `event is a '${origin.type}', which implies '${expected}'`, { kind: 'animal', id: a.id }),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 4 & 5. Nothing dated before origin or after departure (except `note`)
// ---------------------------------------------------------------------------

function checkTimeline(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  const events = byAnimal(effectiveEvents(s.events));

  for (const a of s.animals) {
    const mine = events.get(a.id) ?? [];
    const origin = findOrigin(mine);
    if (origin) {
      const ob = { on: origin.event.occurred_on, precision: origin.event.date_precision };
      for (const e of mine) {
        if (e.type === 'note' || e.id === origin.event.id) continue;
        if (definitelyBefore({ on: e.occurred_on, precision: e.date_precision }, ob)) {
          out.push(
            v(
              4,
              'nothing-before-origin',
              `animal ${a.id}: ${e.type}@${e.occurred_on} (${e.date_precision}) precedes ` +
                `its ${origin.event.type} origin@${origin.event.occurred_on} ` +
                `(${origin.event.date_precision})`, { kind: 'animal', id: a.id }),
          );
        }
      }
    }

    const departure = mine.find((e) => e.type === 'departure');
    if (departure) {
      const db_ = { on: departure.occurred_on, precision: departure.date_precision };
      for (const e of mine) {
        if (e.type === 'note' || e.id === departure.id) continue;
        if (definitelyBefore(db_, { on: e.occurred_on, precision: e.date_precision })) {
          out.push(
            v(
              5,
              'nothing-after-departure',
              `animal ${a.id}: ${e.type}@${e.occurred_on} follows its ` +
                `departure@${departure.occurred_on}`, { kind: 'animal', id: a.id }),
          );
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 6. Every calving names a real calf with a matching birth event
// ---------------------------------------------------------------------------

function checkCalvings(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  const live = effectiveEvents(s.events);
  const animals = new Map(s.animals.map((a) => [a.id, a]));
  const birthsByAnimal = new Map<string, RegistryEvent>();
  for (const e of live) if (e.type === 'birth') birthsByAnimal.set(e.animal_id, e);

  for (const c of live) {
    if (c.type !== 'calving') continue;
    const calfId = c.payload.calf_id as string | undefined;
    if (!calfId) {
      out.push(v(6, 'calving-names-calf', `calving ${c.id} has no calf_id in its payload`));
      continue;
    }
    const calf = animals.get(calfId);
    if (!calf) {
      out.push(
        v(6, 'calving-names-calf', `calving ${c.id} names calf ${calfId}, which does not exist`, { kind: 'animal', id: calfId }),
      );
      continue;
    }
    if (calf.origin !== 'born_on_farm') {
      out.push(
        v(
          6,
          'calving-names-calf',
          `calving ${c.id} names calf ${calfId}, whose origin is '${calf.origin}' ` +
            `rather than 'born_on_farm'`, { kind: 'animal', id: calfId }),
      );
    }
    const birth = birthsByAnimal.get(calfId);
    if (!birth) {
      out.push(
        v(6, 'calving-names-calf', `calf ${calfId} has no birth event`, { kind: 'animal', id: calfId }),
      );
      continue;
    }
    if (birth.occurred_on !== c.occurred_on || birth.date_precision !== c.date_precision) {
      out.push(
        v(
          6,
          'calving-names-calf',
          `calf ${calfId}: birth@${birth.occurred_on}(${birth.date_precision}) does not ` +
            `match calving@${c.occurred_on}(${c.date_precision}). These are the same ` +
            `physical fact; divergent dates mean the timeline lies.`, { kind: 'animal', id: calfId }),
      );
    }
    // The calving payload and the animal row must agree on sex; they are two
    // records of one fact and a divergence means one of them is wrong.
    const calvingSex = c.payload.calf_sex as string | undefined;
    if (calvingSex && calvingSex !== calf.sex) {
      out.push(
        v(
          6,
          'calving-names-calf',
          `calf ${calfId}: registry_animals.sex='${calf.sex}' but calving ${c.id} ` +
            `records calf_sex='${calvingSex}'`, { kind: 'animal', id: calfId }),
      );
    }
    if (birth.payload.calving_event_id !== c.id) {
      out.push(
        v(
          6,
          'calving-names-calf',
          `calf ${calfId}: its birth event points at calving ` +
            `'${String(birth.payload.calving_event_id)}' but calving ${c.id} claims it`, { kind: 'animal', id: calfId }),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 7. Every born_on_farm animal has a dam edge
// ---------------------------------------------------------------------------

function checkParentage(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  const dams = new Set(
    s.parentage.filter((p) => p.relation === 'dam').map((p) => p.child_id),
  );
  for (const a of s.animals) {
    if (a.origin === 'born_on_farm' && !dams.has(a.id)) {
      out.push(
        v(7, 'born-on-farm-has-dam', `animal ${a.id} is born_on_farm but has no dam edge`, { kind: 'animal', id: a.id }),
      );
    }
  }
  const known = new Set(s.animals.map((a) => a.id));
  for (const p of s.parentage) {
    if (!known.has(p.child_id)) {
      out.push(
        v(7, 'born-on-farm-has-dam', `parentage row references unknown child ${p.child_id}`),
      );
    }
    if (p.relation === 'dam' && p.certainty === 'known' && p.parent_ref && !known.has(p.parent_ref)) {
      out.push(
        v(
          7,
          'born-on-farm-has-dam',
          `animal ${p.child_id} names dam ${p.parent_ref}, which is not a registry animal`, { kind: 'animal', id: p.child_id }),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 8. No animal has two open lactations
// ---------------------------------------------------------------------------

function checkLactations(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  const open = new Map<string, LactationRow[]>();
  for (const l of s.lactations) {
    if (l.ended_on !== null) continue;
    const list = open.get(l.animal_id);
    if (list) list.push(l);
    else open.set(l.animal_id, [l]);
  }
  for (const [animalId, list] of open) {
    if (list.length > 1) {
      out.push(
        v(
          8,
          'one-open-lactation',
          `animal ${animalId} has ${list.length} open lactations: ` +
            list.map((l) => l.id).join(', '), { kind: 'animal', id: animalId }),
      );
    }
  }
  // Ids must be derived from the opening calving, or invariant 2's stability
  // guarantee is vacuous.
  for (const l of s.lactations) {
    const expected = (() => {
      try {
        return lactationIdFor(l.opened_by_event_id);
      } catch {
        return null;
      }
    })();
    if (expected === null) {
      out.push(
        v(8, 'one-open-lactation', `lactation ${l.id} has a malformed opened_by_event_id`),
      );
    } else if (expected !== l.id) {
      out.push(
        v(
          8,
          'one-open-lactation',
          `lactation ${l.id} should be ${expected}, derived from its opening calving ` +
            `${l.opened_by_event_id}`,
        ),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 9. No superseded event contributes to any projection
// ---------------------------------------------------------------------------

function checkSuperseded(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  const dead = supersededIds(s.events);
  if (dead.size === 0) return out;

  for (const l of s.lactations) {
    if (dead.has(l.opened_by_event_id)) {
      out.push(
        v(
          9,
          'superseded-excluded',
          `lactation ${l.id} was opened by superseded event ${l.opened_by_event_id}`,
        ),
      );
    }
    if (l.closed_by_event_id && dead.has(l.closed_by_event_id)) {
      out.push(
        v(
          9,
          'superseded-excluded',
          `lactation ${l.id} was closed by superseded event ${l.closed_by_event_id}`,
        ),
      );
    }
  }
  for (const p of s.parentage) {
    if (dead.has(p.source_event_id)) {
      out.push(
        v(
          9,
          'superseded-excluded',
          `parentage ${p.child_id}/${p.relation} derives from superseded event ` +
            `${p.source_event_id}`,
        ),
      );
    }
  }
  // A superseding event must point at an event that exists.
  const ids = new Set(s.events.map((e) => e.id));
  for (const e of s.events) {
    if (e.supersedes_id && !ids.has(e.supersedes_id)) {
      out.push(
        v(
          9,
          'superseded-excluded',
          `event ${e.id} supersedes ${e.supersedes_id}, which does not exist`, { kind: 'animal', id: e.animal_id }),
      );
    }
    if (e.supersedes_id) {
      const target = s.events.find((x) => x.id === e.supersedes_id);
      if (target && target.animal_id !== e.animal_id) {
        out.push(
          v(
            9,
            'superseded-excluded',
            `event ${e.id} (animal ${e.animal_id}) supersedes an event on a DIFFERENT ` +
              `animal ${target.animal_id}`, { kind: 'animal', id: e.animal_id }),
        );
      }
      if (target && target.type !== e.type && !isOriginPromotion(e.type, target.type)) {
        out.push(
          v(
            9,
            'superseded-excluded',
            `event ${e.id} (${e.type}) supersedes an event of a different type ` +
              `(${target.type})`, { kind: 'animal', id: e.animal_id }),
        );
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 10. No duplicate serials; counter >= max issued
// ---------------------------------------------------------------------------

function checkSerials(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  const seen = new Set<string>();
  let maxIssued = 0;

  for (const a of s.animals) {
    if (seen.has(a.id)) {
      out.push(v(10, 'serials-unique-monotonic', `duplicate serial ${a.id}`));
    }
    seen.add(a.id);

    if (!a.id.startsWith(SERIAL_PREFIX)) {
      out.push(
        v(
          10,
          'serials-unique-monotonic',
          `animal id '${a.id}' does not use the '${SERIAL_PREFIX}' prefix`, { kind: 'animal', id: a.id }),
      );
      continue;
    }
    const n = Number(a.id.slice(SERIAL_PREFIX.length));
    if (!Number.isInteger(n) || n < 1) {
      out.push(
        v(10, 'serials-unique-monotonic', `animal id '${a.id}' has a non-numeric serial`, { kind: 'animal', id: a.id }),
      );
      continue;
    }
    if (formatSerial(n) !== a.id) {
      out.push(
        v(
          10,
          'serials-unique-monotonic',
          `animal id '${a.id}' is not canonically padded (expected ${formatSerial(n)})`, { kind: 'animal', id: a.id }),
      );
    }
    maxIssued = Math.max(maxIssued, n);
  }

  if (s.nextSerial <= maxIssued) {
    out.push(
      v(
        10,
        'serials-unique-monotonic',
        `counter next_serial=${s.nextSerial} would reissue an existing serial ` +
          `(highest issued is ${maxIssued}). Serials are never reused.`,
      ),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// 11 & 12. Stored-date conventions
// ---------------------------------------------------------------------------

function checkPrecision(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  for (const e of s.events) {
    if (e.date_precision === 'month' && !e.occurred_on.endsWith('-01')) {
      out.push(
        v(
          11,
          'precision-date-conventions',
          `event ${e.id} is month-precision but dated ${e.occurred_on}; a month row ` +
            `dated mid-month means a known date was silently downgraded`, { kind: 'animal', id: e.animal_id }),
      );
    }
    if (e.date_precision === 'year' && !e.occurred_on.endsWith('-01-01')) {
      out.push(
        v(
          11,
          'precision-date-conventions',
          `event ${e.id} is year-precision but dated ${e.occurred_on}, not January 1`, { kind: 'animal', id: e.animal_id }),
      );
    }
    if (e.date_precision === 'estimated' && !e.occurred_on.endsWith('-01-01')) {
      out.push(
        v(
          11,
          'precision-date-conventions',
          `event ${e.id} is estimated-precision but dated ${e.occurred_on}, not January 1; ` +
            `a specific day at estimated precision is a fabricated day wearing a humility label`, { kind: 'animal', id: e.animal_id }),
      );
    }
    if (e.occurred_time !== null && e.date_precision !== 'day') {
      out.push(
        v(
          12,
          'time-only-at-day-precision',
          `event ${e.id} has occurred_time=${e.occurred_time} at ` +
            `${e.date_precision} precision`, { kind: 'animal', id: e.animal_id }),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 14-17. Milk yield (step 4; docs/records/REGISTRY_MILKING.md §10)
// ---------------------------------------------------------------------------

/**
 * The rules a milk row has to satisfy that no CHECK constraint can see.
 *
 * The status/yield agreement (17) IS enforced by a CHECK, and is checked again
 * here for the same reason invariant 11 re-checks the date conventions: a CHECK
 * only defends rows written after it existed, and this catches the ones that
 * were not.
 *
 * 14 and 15 are the ones that matter, and neither is expressible as a
 * constraint, because both depend on the PROJECTION -- and the projection moves.
 * A backdated dry-off or a late-entered calving re-cuts a lactation boundary
 * under rows that were legitimate when they were written. That is not corruption
 * and it is not the operator's mistake; it is the one place where a milk row and
 * the event log can drift apart, and the only way to see it is to recompute.
 */
function checkMilkings(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  if (s.milkings.length === 0) return out;

  const known = new Set(s.animals.map((a) => a.id));

  const lactsByAnimal = new Map<string, LactationRow[]>();
  for (const l of s.lactations) {
    const list = lactsByAnimal.get(l.animal_id);
    if (list) list.push(l);
    else lactsByAnimal.set(l.animal_id, [l]);
  }
  for (const list of lactsByAnimal.values()) {
    list.sort((a, b) => (a.started_on < b.started_on ? -1 : a.started_on > b.started_on ? 1 : 0));
  }

  const departureOf = new Map<string, RegistryEvent>();
  for (const e of effectiveEvents(s.events)) {
    if (e.type === 'departure') departureOf.set(e.animal_id, e);
  }

  const seen = new Set<string>();

  for (const m of s.milkings) {
    // 14 -- the animal exists at all.
    if (!known.has(m.animal_id)) {
      out.push(
        v(14, 'milking-inside-lactation', `milking ${m.id} references unknown animal ${m.animal_id}`, { kind: 'animal', id: m.animal_id }),
      );
      continue;
    }

    // 14 -- the row falls inside a lactation. Covers "before the first calving",
    // "after a dry-off" and "she has never calved" in one statement.
    const covering = lactationCovering(lactsByAnimal.get(m.animal_id) ?? [], m.occurred_on);
    if (covering === null) {
      out.push(
        v(
          14,
          'milking-inside-lactation',
          `animal ${m.animal_id} has a ${m.session} milking on ${m.occurred_on} but no lactation ` +
            `covering that date -- she was not in milk then. Either the row's date is wrong, or a ` +
            `calving or dry-off has moved underneath it.`, { kind: 'animal', id: m.animal_id }),
      );
    }

    // 15 -- nothing after a departure. The yield equivalent of invariant 5, and
    // unlike a note there is no reading of it that makes sense: a sold animal
    // is not being milked here.
    const dep = departureOf.get(m.animal_id);
    if (dep && definitelyBefore(
      { on: dep.occurred_on, precision: dep.date_precision },
      { on: m.occurred_on, precision: 'day' },
    )) {
      out.push(
        v(
          15,
          'no-milking-after-departure',
          `animal ${m.animal_id} has a ${m.session} milking on ${m.occurred_on}, after its ` +
            `departure on ${dep.occurred_on}`, { kind: 'animal', id: m.animal_id }),
      );
    }

    // 16 -- one row per animal per session. Enforced by UNIQUE; checked here so
    // a database that predates the constraint still reports it.
    const key = `${m.animal_id}\0${m.occurred_on}\0${m.session}`;
    if (seen.has(key)) {
      out.push(
        v(
          16,
          'one-milking-per-session',
          `animal ${m.animal_id} has more than one ${m.session} row on ${m.occurred_on}, which ` +
            `makes the session's completeness uncountable`, { kind: 'animal', id: m.animal_id }),
      );
    }
    seen.add(key);

    // 17 -- status and yield agree.
    const hasNumber = m.yield_litres !== null;
    if ((m.status === 'measured') !== hasNumber) {
      out.push(
        v(
          17,
          'milking-status-matches-yield',
          `milking ${m.id} is '${m.status}' with yield_litres ${JSON.stringify(m.yield_litres)}. ` +
            `'measured' means a number was taken and every other status means one was not.`, { kind: 'milking', on: m.occurred_on, session: m.session }),
      );
    }
    if (m.yield_litres !== null && m.yield_litres < 0) {
      out.push(
        v(17, 'milking-status-matches-yield', `milking ${m.id} has a negative yield ${m.yield_litres}`, { kind: 'milking', on: m.occurred_on, session: m.session }),
      );
    }
    if (m.reason !== null && m.status !== 'not_milked') {
      out.push(
        v(
          17,
          'milking-status-matches-yield',
          `milking ${m.id} carries a reason with status '${m.status}'; a reason only belongs with ` +
            `'not_milked'`, { kind: 'milking', on: m.occurred_on, session: m.session }),
      );
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// 13. resetSchema()'s DROP list contains no registry table (source-level)
// ---------------------------------------------------------------------------

/**
 * The belt-and-braces guard for B1: `seed()` drops and recreates the demo
 * tables, and the regression suite calls it in `beforeEach`. A registry table
 * that ever appeared in that DROP list -- or in the `SCHEMA` const, which the
 * same function recreates -- would lose real, unrecoverable records on the next
 * `npm run seed`.
 *
 * Checked against SOURCE TEXT rather than against a live database, because the
 * failure is someone adding a line to db.ts, and that must fail in CI without a
 * database present.
 */
export function checkDbSourceIsolation(dbSource: string): Violation[] {
  const out: Violation[] = [];

  const resetBody = /export function resetSchema\(\)[\s\S]*?\n}/.exec(dbSource);
  if (!resetBody) {
    // Deliberately NOT an early return: both matchers must report independently,
    // so a source change that defeats one is not masked by the other.
    out.push(
      v(
        13,
        'reset-schema-drops-no-registry-table',
        'could not locate resetSchema() in db.ts -- the guard cannot verify itself, ' +
          'which is worse than a failure. Update the matcher.',
      ),
    );
  } else {
    for (const table of REGISTRY_TABLES) {
      if (resetBody[0].includes(table)) {
        out.push(
          v(
            13,
            'reset-schema-drops-no-registry-table',
            `resetSchema() mentions '${table}'. seed() calls it, and the regression ` +
              `suite calls seed() in beforeEach -- this would destroy real records.`,
          ),
        );
      }
    }
  }

  const schemaConst = /export const SCHEMA = `[\s\S]*?`;/.exec(dbSource);
  if (!schemaConst) {
    out.push(
      v(
        13,
        'reset-schema-drops-no-registry-table',
        'could not locate the SCHEMA const in db.ts. Update the matcher.',
      ),
    );
  } else {
    for (const table of REGISTRY_TABLES) {
      if (schemaConst[0].includes(table)) {
        out.push(
          v(
            13,
            'reset-schema-drops-no-registry-table',
            `the SCHEMA const defines '${table}'. resetSchema() drops everything in ` +
              `SCHEMA and recreates it, so a registry table here is dropped on every seed.`,
          ),
        );
      }
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// The suite
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 18-22. Milk sales, home use and the ledger
// (docs/records/REGISTRY_SALES.md §13)
// ---------------------------------------------------------------------------

/**
 * The rules the sales tables have to satisfy.
 *
 * 18, 19 and part of 22 ARE enforced by constraints, and are checked again here
 * for the same reason invariant 11 re-checks the date conventions: a constraint
 * only defends rows written after it existed.
 *
 * 20 and 21 are the ones no constraint can see, because both reach ACROSS
 * tables -- a dispatch against a destination's range, and a dispatch against
 * the price schedule in force on its date. Those are the two that catch a real
 * mistake rather than a corrupted write:
 *
 *   - A destination's range moved after rows were written against it. Closing a
 *     buyer at the end of last month, when the last delivery was on the 2nd of
 *     this one, leaves rows outside the range that were legitimate when made.
 *   - A billable dispatch whose captured price has no agreement behind it. That
 *     is either a rate that was never recorded, or a price row deleted after the
 *     fact, and in both cases the row is billed at a figure nobody can point at.
 *
 * NOTE WHAT IS DELIBERATELY NOT HERE: "a dispatch on a day with no milking
 * rows". It would fire on every day of the backfill and on every day the milking
 * sheet is skipped, which is many of them. It is a /check report line, not a
 * violation.
 */
function checkSales(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  if (s.destinations.length === 0 && s.dispatches.length === 0 && s.payments.length === 0) {
    return out;
  }

  const byId = new Map(s.destinations.map((d) => [d.id, d]));

  const pricesBy = new Map<string, DestinationPriceRow[]>();
  for (const p of s.prices) {
    const list = pricesBy.get(p.destination_id);
    if (list) list.push(p);
    else pricesBy.set(p.destination_id, [p]);
  }

  // --- 18. One row per destination per session ----------------------------
  const seen = new Set<string>();
  for (const d of s.dispatches) {
    const key = `${d.destination_id}\0${d.occurred_on}\0${d.session}`;
    if (seen.has(key)) {
      out.push(
        v(
          18,
          'duplicate_dispatch',
          `${d.destination_id} has more than one row for ${d.occurred_on} ${d.session}. ` +
            `One row per destination per session is what makes completeness countable.`,
        ),
      );
    }
    seen.add(key);
  }

  for (const d of s.dispatches) {
    const dest = byId.get(d.destination_id);

    // --- 19. Status, litres and price agree -------------------------------
    if ((d.status === 'taken') !== (d.litres !== null)) {
      out.push(
        v(
          19,
          'dispatch_status_disagrees',
          `dispatch ${d.id} is '${d.status}' with litres=${JSON.stringify(d.litres)}. ` +
            `'taken' means a number and 'none' means no milk left the bulk.`, { kind: 'dispatch', on: d.occurred_on, session: d.session }),
      );
    }
    if ((d.price_minor === null) !== (d.price_unit_litres === null)) {
      out.push(
        v(
          19,
          'dispatch_half_a_price',
          `dispatch ${d.id} carries ${d.price_minor === null ? 'a lot size with no rate' : 'a rate with no lot size'}. ` +
            `A figure without its unit is not a price -- it is a factor-of-forty error waiting to happen.`, { kind: 'dispatch', on: d.occurred_on, session: d.session }),
      );
    }
    if (dest !== undefined) {
      const wantsPrice = dest.billable && d.status === 'taken';
      if (wantsPrice && d.price_minor === null) {
        out.push(
          v(
            19,
            'billable_dispatch_unpriced',
            `dispatch ${d.id} to ${dest.name} took ${d.litres} L and captured no price, so it ` +
              `is billed at nothing.`, { kind: 'dispatch', on: d.occurred_on, session: d.session }),
        );
      }
      if (!dest.billable && d.price_minor !== null) {
        out.push(
          v(
            19,
            'unbillable_dispatch_priced',
            `dispatch ${d.id} to ${dest.name} carries a price, but ${dest.name} is not billed. ` +
              `Milk kept for the house must never reach anyone's balance.`, { kind: 'dispatch', on: d.occurred_on, session: d.session }),
        );
      }
    }

    // --- 20. Nothing outside the destination's active range ---------------
    if (dest === undefined) {
      out.push(
        v(20, 'dispatch_unknown_destination', `dispatch ${d.id} names unknown destination '${d.destination_id}'`, { kind: 'dispatch', on: d.occurred_on, session: d.session }),
      );
    } else if (!activeOn(dest, d.occurred_on)) {
      out.push(
        v(
          20,
          'dispatch_outside_range',
          `dispatch ${d.id} is dated ${d.occurred_on}, outside ${dest.name}'s range ` +
            `(${dest.started_on} to ${dest.ended_on ?? 'open'}). Either the row or the range is wrong.`, { kind: 'dispatch', on: d.occurred_on, session: d.session }),
      );
    }

    // --- 21. A billable dispatch has an agreement behind its price --------
    if (dest !== undefined && dest.billable && d.status === 'taken') {
      if (priceInForce(pricesBy.get(d.destination_id) ?? [], d.occurred_on) === null) {
        out.push(
          v(
            21,
            'no_price_agreement',
            `dispatch ${d.id} to ${dest.name} on ${d.occurred_on} was billed, but no price ` +
              `agreement covers that date. The figure on the row is one nobody can point at.`, { kind: 'dispatch', on: d.occurred_on, session: d.session }),
        );
      }
    }
  }

  // --- 21. Price agreements are unambiguous -------------------------------
  const priceSeen = new Set<string>();
  for (const p of s.prices) {
    const key = `${p.destination_id}\0${p.effective_from}`;
    if (priceSeen.has(key)) {
      out.push(
        v(
          21,
          'duplicate_price',
          `${p.destination_id} has two prices effective from ${p.effective_from}. ` +
            `A second price on the same date is a typo, not a change, and which one wins is silent.`,
        ),
      );
    }
    priceSeen.add(key);

    // --- 22. Nothing bills a non-billable destination --------------------
    const dest = byId.get(p.destination_id);
    if (dest === undefined) {
      out.push(v(22, 'price_unknown_destination', `price ${p.id} names unknown destination '${p.destination_id}'`));
    } else if (!dest.billable) {
      out.push(
        v(
          22,
          'unbillable_priced',
          `${dest.name} is not billed but has a price agreement. Pricing home milk would put ` +
            `the farm's own milk in somebody's balance.`,
        ),
      );
    }
  }

  // --- 22. Payments, and the signed-adjustment rule -----------------------
  for (const p of s.payments) {
    const dest = byId.get(p.destination_id);
    if (dest === undefined) {
      out.push(v(22, 'payment_unknown_destination', `payment ${p.id} names unknown destination '${p.destination_id}'`));
      continue;
    }
    if (!dest.billable) {
      out.push(
        v(22, 'unbillable_paid', `${dest.name} is not billed but has a payment against it`),
      );
    }
    if (p.method !== 'adjustment' && p.amount_minor <= 0) {
      out.push(
        v(
          22,
          'payment_not_positive',
          `payment ${p.id} is a ${p.method} of ${p.amount_minor} paisa. Cash and bank are money ` +
            `that changed hands; only an adjustment may be signed.`,
        ),
      );
    }
    if (p.method === 'adjustment' && (p.note === null || p.note.trim().length === 0)) {
      out.push(
        v(
          22,
          'silent_adjustment',
          `payment ${p.id} is an adjustment with no note. A signed number with no sentence ` +
            `attached cannot be audited later.`,
        ),
      );
    }
    // 20, for payments.
    if (!activeOn(dest, p.occurred_on)) {
      out.push(
        v(
          20,
          'payment_outside_range',
          `payment ${p.id} is dated ${p.occurred_on}, outside ${dest.name}'s range ` +
            `(${dest.started_on} to ${dest.ended_on ?? 'open'})`,
        ),
      );
    }
  }

  return out;
}

/**
 * Invariants 3 through 12, plus a projection-agreement check.
 *
 * The agreement check is what makes invariant 1 meaningful WITHOUT a second
 * database: it recomputes each animal's projection from the event log and
 * compares it to what is stored. The callers still run the full rebuild-diff,
 * but this catches a divergence with a per-animal message rather than a
 * whole-table diff.
 */
// ---------------------------------------------------------------------------
// 23-28. People, engagements, packages and the wage ledger
// (docs/records/REGISTRY_PAYROLL.md §13)
// ---------------------------------------------------------------------------

/**
 * The rules the labour tables have to satisfy.
 *
 * 25, 27 and part of 28 ARE enforced by constraints and are checked again here,
 * for the reason invariant 11 re-checks the date conventions: a constraint only
 * defends rows written after it existed, and every destination in the live
 * database predates migration 7.
 *
 * 23, 24 and 26 are the ones no constraint can see. 23 and 26 reach ACROSS
 * tables; 24 reaches across ROWS, which a CHECK cannot do at all -- that is
 * exactly why the schema's UNIQUE only stops two periods with the same start,
 * and why overlap has to be caught here.
 *
 * ---------------------------------------------------------------------------
 * NOTE WHAT IS DELIBERATELY NOT HERE
 * ---------------------------------------------------------------------------
 * Overlapping ENGAGEMENTS, more than one open engagement, a wage period outside
 * its engagement's range, and a wage amount differing from the term in force.
 * All four fire on rows the farm asked to be able to write, so all four are
 * REPORT LINES in labourReport() rather than violations. Making any of them a
 * violation would train people to ignore /check, which costs more than the four
 * are worth -- the same call checkSales() makes for "a dispatch on a day with
 * no milking rows".
 */
function checkLabour(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  if (
    s.people.length === 0 &&
    s.engagements.length === 0 &&
    s.wagePeriods.length === 0 &&
    s.wagePayments.length === 0
  ) {
    return out;
  }

  const peopleById = new Map(s.people.map((p) => [p.id, p]));
  const engagementsById = new Map(s.engagements.map((e) => [e.id, e]));

  const termsBy = new Map<string, PayTermRow[]>();
  for (const t of s.terms) {
    const list = termsBy.get(t.engagement_id);
    if (list) list.push(t);
    else termsBy.set(t.engagement_id, [t]);
  }

  // --- 23. Terms are unambiguous and present ------------------------------
  const seenTerm = new Set<string>();
  for (const t of s.terms) {
    const key = `${t.engagement_id}\0${t.effective_from}`;
    if (seenTerm.has(key)) {
      out.push(
        v(
          23,
          'duplicate_pay_term',
          `engagement ${t.engagement_id} has more than one package effective ` +
            `${t.effective_from}. A second one on the same date is a typo, and which one ` +
            `applied would be silent.`,
        ),
      );
    }
    seenTerm.add(key);
  }

  // --- 26. Nothing references an unknown person or engagement --------------
  for (const e of s.engagements) {
    if (!peopleById.has(e.person_id)) {
      out.push(
        v(26, 'engagement_unknown_person', `engagement ${e.id} names unknown person '${e.person_id}'`),
      );
    }
  }
  for (const t of s.terms) {
    if (!engagementsById.has(t.engagement_id)) {
      out.push(
        v(26, 'term_unknown_engagement', `package ${t.id} names unknown engagement '${t.engagement_id}'`),
      );
    }
  }
  const termIds = new Set(s.terms.map((t) => t.id));
  for (const b of s.benefits) {
    if (!termIds.has(b.term_id)) {
      out.push(v(26, 'benefit_unknown_term', `benefit ${b.id} names unknown package '${b.term_id}'`));
    }
  }
  for (const p of s.wagePayments) {
    if (!peopleById.has(p.person_id)) {
      out.push(
        v(26, 'wage_payment_unknown_person', `wage payment ${p.id} names unknown person '${p.person_id}'`),
      );
    }
  }

  // --- 25. Benefit lines are well formed ----------------------------------
  for (const b of s.benefits) {
    if ((b.quantity === null) !== (b.unit === null)) {
      out.push(
        v(
          25,
          'benefit_half_a_quantity',
          `benefit ${b.id} carries ${b.quantity === null ? 'a unit with no quantity' : 'a quantity with no unit'}. ` +
            `A figure without its unit is not an amount.`,
        ),
      );
    }
    if (b.quantity !== null && b.period === null) {
      out.push(
        v(25, 'benefit_no_period', `benefit ${b.id} has a quantity but does not say per what`),
      );
    }
    if (b.except_month !== null && b.period !== 'day' && b.period !== 'month') {
      out.push(
        v(25, 'benefit_except_not_regular', `benefit ${b.id} skips a month but is not daily or monthly`),
      );
    }
    if ((b.period === 'year') !== (b.month !== null)) {
      out.push(
        v(25, 'benefit_year_and_month', `benefit ${b.id} must name a month exactly when it is yearly`),
      );
    }
    if (b.quantity !== null && b.quantity <= 0) {
      out.push(v(25, 'benefit_not_positive', `benefit ${b.id} has quantity ${b.quantity}`));
    }
    if (b.kind === 'other' && (b.note === null || b.note.trim().length === 0)) {
      out.push(
        v(
          25,
          'benefit_other_unlabelled',
          `benefit ${b.id} is 'other' with no note -- nobody can price it later`,
        ),
      );
    }
  }

  // --- 24. Wage periods do not overlap within an engagement ---------------
  //
  // THE ONE HARD RULE in a deliberately loose model. Engagements may overlap;
  // wage periods on one may not, because that is paying twice for the same days.
  const periodsBy = new Map<string, typeof s.wagePeriods>();
  for (const w of s.wagePeriods) {
    if (!engagementsById.has(w.engagement_id)) {
      out.push(
        v(
          26,
          'wage_period_unknown_engagement',
          `wage period ${w.id} names unknown engagement '${w.engagement_id}'`,
        ),
      );
      continue;
    }
    const list = periodsBy.get(w.engagement_id);
    if (list) list.push(w);
    else periodsBy.set(w.engagement_id, [w]);
  }
  for (const [engagementId, list] of periodsBy) {
    const sorted = [...list].sort((a, b) => (a.from_on < b.from_on ? -1 : 1));
    for (let i = 1; i < sorted.length; i++) {
      if (rangesOverlap(sorted[i - 1], sorted[i])) {
        out.push(
          v(
            24,
            'overlapping_wage_period',
            `engagement ${engagementId} has overlapping periods ` +
              `${sorted[i - 1].from_on}..${sorted[i - 1].to_on} and ` +
              `${sorted[i].from_on}..${sorted[i].to_on}. That is paying twice for the same days.`,
          ),
        );
      }
    }

    // --- 23, second half. A wage needs an agreement behind it -------------
    //
    // BONUSES ARE EXEMPT, deliberately: a bonus is a decision rather than a
    // rate, and demanding a term for one would flag the commonest reason a
    // bonus exists.
    const terms = termsBy.get(engagementId) ?? [];
    for (const w of sorted) {
      if (w.kind !== 'wage') continue;
      if (termInForce(terms, w.from_on) === null) {
        out.push(
          v(
            23,
            'wage_period_unpriced',
            `wage period ${w.id} (${w.from_on}) has no package agreement in force, so it is ` +
              `a figure nobody can point at.`,
          ),
        );
      }
    }
  }

  // --- 27. Only adjustments are signed ------------------------------------
  for (const p of s.wagePayments) {
    if (p.method !== 'adjustment' && p.amount_minor <= 0) {
      out.push(
        v(
          27,
          'wage_payment_not_positive',
          `wage payment ${p.id} is a ${p.method} of ${p.amount_minor}. Cash and bank are money ` +
            `that changed hands; to reduce what is owed, record an adjustment and say why.`,
        ),
      );
    }
    if (
      p.method === 'adjustment' &&
      (p.amount_minor === 0 || p.note === null || p.note.trim().length === 0)
    ) {
      out.push(
        v(
          27,
          'adjustment_unexplained',
          `wage payment ${p.id} is an adjustment with no reason attached, which is unauditable ` +
            `a month later.`,
        ),
      );
    }
  }

  // --- 28. Staff destinations and people agree -----------------------------
  const staffSeen = new Map<string, string>();
  for (const d of s.destinations) {
    const isStaff = d.kind === 'staff';
    if (isStaff !== (d.person_id !== null)) {
      out.push(
        v(
          28,
          'staff_destination_disagrees',
          `destination ${d.id} is '${d.kind}' with person_id ${JSON.stringify(d.person_id)}. ` +
            `A staff destination names a person and a destination naming a person is staff milk.`,
        ),
      );
      continue;
    }
    if (!isStaff) continue;

    if (d.billable) {
      out.push(
        v(
          28,
          'staff_destination_billable',
          `destination ${d.id} allocates milk as part of pay and is billable. That would give ` +
            `one person two balances, a buyer balance and a wage balance, settled separately.`,
        ),
      );
    }
    if (d.person_id !== null && !peopleById.has(d.person_id)) {
      out.push(
        v(28, 'staff_destination_unknown_person', `destination ${d.id} names unknown person '${d.person_id}'`),
      );
    }
    const prior = d.person_id === null ? undefined : staffSeen.get(d.person_id);
    if (prior !== undefined) {
      out.push(
        v(
          28,
          'two_milk_destinations',
          `${d.person_id} has two milk destinations (${prior} and ${d.id}), so "what did they ` +
            `take" has two answers.`,
        ),
      );
    }
    if (d.person_id !== null) staffSeen.set(d.person_id, d.id);
  }

  return out;
}

/**
 * The labour REPORT -- things worth seeing that are not violations.
 *
 * Every line here fires on rows the farm asked to be able to write, which is
 * precisely why none of them is an invariant. Kept separate from Violation[] so
 * that /check can render them differently: a violation says something is wrong,
 * a report line says something is worth a look.
 */


export function labourReport(s: RegistrySnapshot, asOf: string): LabourReportLine[] {
  const out: LabourReportLine[] = [];
  const line = (kind: LabourReportLine['kind'], detail: string, context: NonNullable<LabourReportLine['context']>) => out.push({ kind, detail, context });

  const known = new Set(s.people.map((p) => p.identifier.toLowerCase()));

  // --- identifiers used on records that match no person -------------------
  //
  // Expected to fire, and that is the point: it will name the vet, whoever sold
  // the farm a buffalo, and every name entered before registry_people existed.
  // It is a WORKLIST for deciding who is a person, not a defect list.
  if (s.people.length > 0) {
    const seen = new Map<string, number>();
    const note = (value: string | null) => {
      if (value === null) return;
      const t = value.trim();
      if (t.length === 0 || known.has(t.toLowerCase())) return;
      seen.set(t, (seen.get(t) ?? 0) + 1);
    };
    for (const e of s.events) note(e.observed_by);
    for (const m of s.milkings) note(m.observed_by);
    for (const d of s.dispatches) note(d.observed_by);
    for (const p of s.payments) note(p.observed_by);
    for (const [value, count] of [...seen].sort((a, b) => b[1] - a[1])) {
      line(
        'unknown_identifier',
        `'${value}' appears on ${count} record${count === 1 ? '' : 's'} and is not a person on ` +
          `file. Either they should be, or the name is a variant of somebody who already is.`,
        { kind: 'unknown_identifier', identifier: value, recordCount: count },
      );
    }
  }

  const peopleById = new Map(s.people.map((p) => [p.id, p]));
  const byPerson = new Map<string, typeof s.engagements>();
  for (const e of s.engagements) {
    const list = byPerson.get(e.person_id);
    if (list) list.push(e);
    else byPerson.set(e.person_id, [e]);
  }

  for (const [personId, list] of byPerson) {
    const who = peopleById.get(personId)?.identifier ?? personId;
    const sorted = [...list].sort((a, b) => (a.started_on < b.started_on ? -1 : 1));
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      const prevEnd = prev.ended_on;
      if (prevEnd === null || prevEnd >= cur.started_on) {
        line(
          'overlapping_engagements',
          `${who} has overlapping stints (${stintWords(prev.started_on, prevEnd)} and ` +
            `${stintWords(cur.started_on, cur.ended_on)}). Legitimate if they hold two roles.`,
          { kind: 'overlapping_engagements', personId, engagementIds: [prev.id, cur.id] },
        );
      }
    }
    const open = sorted.filter(
      (e) => e.started_on <= asOf && (e.ended_on === null || asOf <= e.ended_on),
    );
    if (open.length > 1) {
      line(
        'multiple_open_engagements',
        `${who} has ${open.length} stints open on ${periodWords(asOf, asOf)}. A wage period has to name which one.`,
        { kind: 'multiple_open_engagements', personId, engagementIds: open.map(e => e.id), asOf },
      );
    }
  }

  const engagementsById = new Map(s.engagements.map((e) => [e.id, e]));
  const termsBy = new Map<string, PayTermRow[]>();
  for (const t of s.terms) {
    const list = termsBy.get(t.engagement_id);
    if (list) list.push(t);
    else termsBy.set(t.engagement_id, [t]);
  }

  for (const w of s.wagePeriods) {
    const e = engagementsById.get(w.engagement_id);
    if (e === undefined) continue;
    const who = peopleById.get(e.person_id)?.identifier ?? e.person_id;

    if (w.from_on < e.started_on || (e.ended_on !== null && w.to_on > e.ended_on)) {
      line(
        'wage_period_outside_engagement',
        `${who} has a wage for ${periodWords(w.from_on, w.to_on)} outside the stint ` +
          `(${stintWords(e.started_on, e.ended_on)}). A final settlement after leaving looks ` +
          `exactly like this and is legitimate.`,
        { kind: 'wage_period_outside_engagement', personId: e.person_id, wageId: w.id, engagementId: e.id, fromOn: w.from_on, toOn: w.to_on },
      );
    }

    // A deviation is EXPECTED for any month with leave or an adjustment. It is
    // reported so it is visible, and never refused -- the direct analogue of a
    // dispatch billed at a deliberate discount.
    if (w.kind === 'wage') {
      const term = termInForce(termsBy.get(w.engagement_id) ?? [], w.from_on);
      const agreed = term === null ? null : agreedCash(term, w.from_on);
      if (agreed !== null && agreed !== w.amount_minor) {
        line(
          'amount_differs_from_term',
          `${who} has a recorded wage of ${formatMinor(w.amount_minor)} for ${periodWords(w.from_on, w.to_on)} against an agreement ` +
            `of ${formatMinor(agreed)}. Expected whenever there was leave or an adjustment.`,
          { kind: 'amount_differs_from_term', personId: e.person_id, wageId: w.id, engagementId: e.id, amountMinor: w.amount_minor, agreementMinor: agreed, fromOn: w.from_on, toOn: w.to_on },
        );
      }
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// 29. A breeding event is on a female, at a precision it can have
// ---------------------------------------------------------------------------

function checkBreeding(s: RegistrySnapshot): Violation[] {
  const out: Violation[] = [];
  const sex = new Map(s.animals.map((a) => [a.id, a.sex]));
  for (const e of effectiveEvents(s.events)) {
    if (!(BREEDING_EVENT_TYPES as readonly string[]).includes(e.type)) continue;
    const target = { kind: 'animal' as const, id: e.animal_id };
    if (sex.get(e.animal_id) !== 'female') {
      out.push(
        v(29, 'breeding-event-shape', `event ${e.id} is a ${e.type} on ${e.animal_id}, which is not female`, target),
      );
    }
    const refusal = breedingPrecisionAllowed(
      e.type as BreedingEventType,
      e.payload as { service_type?: string },
      e.date_precision,
      e.occurred_time,
    );
    if (refusal) {
      out.push(v(29, 'breeding-event-shape', `event ${e.id} (${e.type}@${e.occurred_on}): ${refusal}`, target));
    }
    const allowedOn: Record<string, string> = {
      ambiguous_service: 'insemination',
      early_check: 'pregnancy_check',
      check_without_service: 'pregnancy_check',
      no_heat_sign: 'insemination',
      heat_after_positive: 'heat_observed',
      calving_before_window: 'calving',
      calving_past_extreme: 'calving',
    };
    for (const check of e.override_checks) {
      if (allowedOn[check] && allowedOn[check] !== e.type) {
        out.push(
          v(29, 'breeding-event-shape', `event ${e.id} is a ${e.type} but records an override of '${check}', which belongs to a ${allowedOn[check]}`, target),
        );
      }
    }
  }
  return out;
}

export function checkSnapshot(s: RegistrySnapshot, asOf: string): Violation[] {
  return [
    ...checkOrigin(s),
    ...checkTimeline(s),
    ...checkCalvings(s),
    ...checkParentage(s),
    ...checkLactations(s),
    ...checkSuperseded(s),
    ...checkSerials(s),
    ...checkPrecision(s),
    ...checkMilkings(s),
    ...checkSales(s),
    ...checkLabour(s),
    ...checkBreeding(s),
    ...checkProjectionAgreement(s, asOf),
  ];
}

/** Recompute every projection and compare to what is stored (invariant 1's core). */
export function checkProjectionAgreement(
  s: RegistrySnapshot,
  asOf: string,
): Violation[] {
  const out: Violation[] = [];
  const events = byAnimal(s.events);

  const storedStatus = new Map(s.statuses.map((r) => [r.animal_id, r]));
  const storedLact = new Map<string, LactationRow[]>();
  for (const l of s.lactations) {
    const list = storedLact.get(l.animal_id);
    if (list) list.push(l);
    else storedLact.set(l.animal_id, [l]);
  }

  for (const animal of s.animals) {
    const p = projectAnimal({ animal, events: events.get(animal.id) ?? [], asOf });

    const stored = storedStatus.get(animal.id);
    if (!stored) {
      out.push(
        v(1, 'rebuild-fidelity', `animal ${animal.id} has no stored status row`, { kind: 'animal', id: animal.id }),
      );
    } else if (JSON.stringify(sortKeys(stored)) !== JSON.stringify(sortKeys(p.status))) {
      out.push(
        v(
          1,
          'rebuild-fidelity',
          `animal ${animal.id} status: stored ${JSON.stringify(sortKeys(stored))} ` +
            `!= derived ${JSON.stringify(sortKeys(p.status))}`, { kind: 'animal', id: animal.id }),
      );
    }

    const mine = (storedLact.get(animal.id) ?? []).map((l) => JSON.stringify(sortKeys(l)));
    const derived = p.lactations.map((l) => JSON.stringify(sortKeys(l)));
    if (mine.slice().sort().join('|') !== derived.slice().sort().join('|')) {
      out.push(
        v(
          1,
          'rebuild-fidelity',
          `animal ${animal.id} lactations: ${mine.length} stored vs ` +
            `${derived.length} derived, or contents differ`, { kind: 'animal', id: animal.id }),
      );
    }
  }
  return out;
}

// Row types are interfaces, which TypeScript does not consider assignable to
// Record<string, unknown> (no implicit index signature). These helpers take
// `object` and narrow internally so every row type works without each one
// growing an index signature it does not otherwise want.
function sortKeys(o: object): Record<string, unknown> {
  const src = o as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(src).sort()) out[k] = src[k];
  return out;
}

/**
 * Canonical multiset key for a projection row (invariant 1).
 *
 * SQLite files are NOT byte-comparable for identical content -- page layout,
 * freelists and WAL state all differ -- so "byte-identical" would fail for
 * reasons that mean nothing. This is the same multiset approach verify.ts
 * already uses for farm events.
 */
export function rowKey(row: object): string {
  const src = row as Record<string, unknown>;
  return Object.keys(src)
    .sort()
    .map((k) => `${k}=${JSON.stringify(src[k] ?? null)}`)
    .join(' | ');
}

/**
 * Multiset diff between two row-sets. Empty means identical.
 *
 * Messages name WHICH SIDE a row is missing from rather than saying
 * "expected"/"unexpected": both sides here are real row-sets (what is stored vs
 * what a rebuild produces), and neither is more authoritative than the other
 * until you know which way the difference runs. "unexpected row" would read
 * backwards for the common case of a deleted stored row.
 */
export function diffRowSets(
  label: string,
  stored: readonly object[],
  rebuilt: readonly object[],
  sides: { stored: string; rebuilt: string } = { stored: 'stored', rebuilt: 'rebuilt' },
): string[] {
  const failures: string[] = [];
  const remaining = new Map<string, number>();
  for (const r of rebuilt) {
    const k = rowKey(r);
    remaining.set(k, (remaining.get(k) ?? 0) + 1);
  }
  for (const e of stored) {
    const k = rowKey(e);
    const n = remaining.get(k) ?? 0;
    if (n === 0) {
      failures.push(`${label}: in ${sides.stored} but NOT in ${sides.rebuilt}: ${k}`);
    } else {
      remaining.set(k, n - 1);
    }
  }
  for (const [k, n] of remaining) {
    if (n > 0) {
      failures.push(`${label}: in ${sides.rebuilt} but NOT in ${sides.stored} (x${n}): ${k}`);
    }
  }
  return failures;
}

const MONTH_WORDS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Oct 2026" for a whole month, "1–15 Nov 2026" within one, else both days in words. */
/** "12 Jul 2026 onwards" or "12 Jul to 30 Sep 2026": a stint in words, open or closed. */
function stintWords(from: string, to: string | null | undefined): string {
  return to ? periodWords(from, to) : `${periodWords(from, from)} onwards`;
}

export function periodWords(from: string, to: string): string {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const day = (y: number, m: number, d: number) => `${d} ${MONTH_WORDS[m - 1]} ${y}`;
  if (from === to) return day(fy, fm, fd);
  if (fy === ty && fm === tm) {
    const last = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
    return fd === 1 && td === last ? `${MONTH_WORDS[fm - 1]} ${fy}` : `${fd}–${td} ${MONTH_WORDS[fm - 1]} ${fy}`;
  }
  return `${day(fy, fm, fd)} to ${day(ty, tm, td)}`;
}
