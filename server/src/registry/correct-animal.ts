// Animal registry -- correcting an animal's own details after it was entered.
//
// Two kinds of fact, stored in two places, so corrected in two ways:
//
//   name, tag, post, sex   columns on the identity row. They are attributes, not
//                          identity (docs/records/REGISTRY.md, Decision 5), so the
//                          row is updated.
//   arrival / birth date   the origin EVENT. The log is append-only, so a
//                          superseding origin event is written, as correctCalving
//                          does for a calving.
//
// Updating the row would by itself forget the old value, so every correction
// also appends a `note` saying what changed, from what, and why. The note
// carries who recorded it and from what source, like any other event.

import { RegistryError } from './errors';
import { assertDatePrecision, newEventId } from './events';
import { healthList } from './health';
import { definitelyBefore } from './invariants';
import { effectiveEvents } from './project';
import { rebuildAnimals } from './projectStore';
import type { Db } from './schema';
import { appendEvent, eventsForAnimal, getAnimal } from './store';
import type { DatePrecision, OverrideRecord, Provenance, RegistryEvent, RegistrySex } from './types';

export interface CorrectAnimalInput {
  animal_id: string;
  /** Absent leaves a field alone; null clears it. */
  name?: string | null;
  tag_no?: string | null;
  post_no?: string | null;
  sex?: RegistrySex;
  /** The origin event's date: arrival for a bought animal, birth for one born here. */
  origin_on?: string;
  origin_precision?: DatePrecision;
  /** A bought animal's birth date, which its arrival event carries. Null clears it. */
  birth?: { on: string; precision: DatePrecision } | null;
  /** Why, in the operator's words. Goes on the note. */
  reason?: string | null;
  provenance: Provenance;
  asOf: string;
}

export interface CorrectAnimalResult {
  note_event_id: string;
}

/** The events only a female can have. Any one of them fixes the sex. */
const FEMALE_EVENTS: readonly RegistryEvent['type'][] = [
  'calving', 'dry_off', 'heat_observed', 'insemination', 'pregnancy_check', 'abortion', 'null_observation',
];

const shown = (v: string | null): string => v ?? 'none';
const shownDate = (d: { on: string; precision: DatePrecision } | null): string =>
  d === null ? 'none' : d.precision === 'day' ? d.on : `${d.on} (${d.precision})`;
const sameDate = (
  a: { on: string; precision: DatePrecision } | null,
  b: { on: string; precision: DatePrecision } | null,
): boolean => a?.on === b?.on && a?.precision === b?.precision;

export function correctAnimal(db: Db, input: CorrectAnimalInput): CorrectAnimalResult {
  if (input.sex !== undefined && input.sex !== 'female' && input.sex !== 'male') {
    throw new RegistryError('invalid_payload', `sex must be 'female' or 'male', got '${String(input.sex)}'`, 'sex');
  }

  return db.transaction((): CorrectAnimalResult => {
    const id = input.animal_id;
    const animal = getAnimal(db, id);
    if (!animal) throw new RegistryError('unknown_animal', `unknown registry animal '${id}'`, 'animal_id');
    const events = effectiveEvents(eventsForAnimal(db, id));
    const origin = events.find((e) => e.type === 'birth' || e.type === 'acquired');
    if (!origin) {
      throw new RegistryError('no_origin_event', `animal '${id}' has no birth or arrival event to correct`, 'animal_id');
    }

    const changes: string[] = [];
    const touched = new Set([id]);

    // --- the identity row -------------------------------------------------
    const row = { ...animal };
    for (const [key, label] of [['name', 'Name'], ['tag_no', 'Ear tag'], ['post_no', 'Post number']] as const) {
      const next = input[key];
      if (next === undefined || next === animal[key]) continue;
      changes.push(`${label}: ${shown(animal[key])} → ${shown(next)}`);
      row[key] = next;
    }

    const sexChanged = input.sex !== undefined && input.sex !== animal.sex;
    if (sexChanged) {
      const female = events.find((e) => FEMALE_EVENTS.includes(e.type));
      if (input.sex === 'male' && female) {
        throw new RegistryError(
          'sex_mismatch',
          `animal '${id}' has a ${female.type.replace(/_/g, ' ')} on ${female.occurred_on}, which only a ` +
            `female can have. If that record belongs to another animal, it is the record that is wrong, not the sex.`,
          'sex',
        );
      }
      changes.push(`Sex: ${animal.sex} → ${input.sex}`);
      row.sex = input.sex!;
    }

    // --- the origin event -------------------------------------------------
    const wasOrigin = { on: origin.occurred_on, precision: origin.date_precision };
    const nowOrigin =
      input.origin_on === undefined
        ? wasOrigin
        : { on: input.origin_on, precision: input.origin_precision as DatePrecision };
    const calvingId = origin.type === 'birth' ? ((origin.payload.calving_event_id as string | null) ?? null) : null;
    const originMoved = !sameDate(wasOrigin, nowOrigin);
    if (originMoved) {
      if (calvingId !== null) {
        throw new RegistryError(
          'inconsistent_pair',
          `'${id}' was born at a calving of '${String(origin.payload.dam_id)}', and the two dates are one ` +
            `fact. Correct that calving on '${String(origin.payload.dam_id)}' and this birth date moves with it.`,
          'origin_on',
        );
      }
      assertDate(nowOrigin, 'origin_on', 'origin_precision');
      const earlier = events.find(
        (e) =>
          e.type !== 'note' && e.id !== origin.id &&
          definitelyBefore({ on: e.occurred_on, precision: e.date_precision }, nowOrigin),
      );
      if (earlier) {
        throw new RegistryError(
          'event_before_origin',
          `animal '${id}' already has a ${earlier.type.replace(/_/g, ' ')} on ${earlier.occurred_on}, before ` +
            `${nowOrigin.on}. It cannot have ${origin.type === 'birth' ? 'been born' : 'arrived'} after that.`,
          'origin_on',
        );
      }
      // A dose given before the animal's own record starts must say why
      // (health.ts). Moving the start past one would leave it unexplained.
      const dose = healthList(db, 'administrations', id).find(
        (r) =>
          !r.external_history_reason &&
          definitelyBefore({ on: r.occurred_on, precision: r.date_precision }, nowOrigin),
      );
      if (dose) {
        throw new RegistryError(
          'event_before_origin',
          `animal '${id}' already has a dose recorded on ${dose.occurred_on}, before ${nowOrigin.on}. ` +
            `If it was given before the animal came, say so on that dose first.`,
          'origin_on',
        );
      }
      changes.push(`${origin.type === 'birth' ? 'Born' : 'Arrived'}: ${shownDate(wasOrigin)} → ${shownDate(nowOrigin)}`);
    }

    const payload: Record<string, unknown> = { ...origin.payload };
    let birthMoved = false;
    if (input.birth !== undefined) {
      if (origin.type !== 'acquired') {
        throw new RegistryError(
          'invalid_payload',
          `'${id}' was born here, so its birth date is its origin date`,
          'birth_on',
        );
      }
      const was =
        origin.payload.estimated_birth_on == null
          ? null
          : {
              on: origin.payload.estimated_birth_on as string,
              precision: origin.payload.estimated_birth_precision as DatePrecision,
            };
      birthMoved = !sameDate(was, input.birth);
      if (birthMoved) {
        if (input.birth !== null) assertDate(input.birth, 'birth_on', 'birth_precision');
        payload.estimated_birth_on = input.birth?.on ?? null;
        payload.estimated_birth_precision = input.birth?.precision ?? null;
        changes.push(`Born: ${shownDate(was)} → ${shownDate(input.birth)}`);
      }
    }
    if ((originMoved || birthMoved) && origin.type === 'acquired' && payload.estimated_birth_on != null) {
      const born = {
        on: payload.estimated_birth_on as string,
        precision: payload.estimated_birth_precision as DatePrecision,
      };
      if (definitelyBefore(nowOrigin, born)) {
        throw new RegistryError(
          'invalid_payload',
          `the birth date ${born.on} is after the arrival date ${nowOrigin.on}`,
          birthMoved ? 'birth_on' : 'origin_on',
        );
      }
    }

    if (changes.length === 0) {
      throw new RegistryError('invalid_payload', 'nothing was changed, so there is no correction to record');
    }

    db.prepare(
      `UPDATE registry_animals SET name = @name, sex = @sex, tag_no = @tag_no, post_no = @post_no WHERE id = @id`,
    ).run({ id, name: row.name, sex: row.sex, tag_no: row.tag_no, post_no: row.post_no });

    // A birth event repeats the sex, and a calving repeats its calf's. All of
    // them are replaced together: invariant 6 rejects any pair that disagrees.
    if (sexChanged && origin.type === 'birth') payload.sex = input.sex;
    if (sexChanged && calvingId !== null) {
      const damId = origin.payload.dam_id as string;
      const calving = effectiveEvents(eventsForAnimal(db, damId)).find((e) => e.id === calvingId);
      if (!calving) {
        throw new RegistryError(
          'inconsistent_pair',
          `'${id}' names calving '${calvingId}' on '${damId}', which is not there. Run verify:registry first.`,
          'sex',
        );
      }
      const replacement = newEventId();
      supersede(db, calving, { id: replacement, payload: { ...calving.payload, calf_sex: input.sex } }, input);
      payload.calving_event_id = replacement;
      touched.add(damId);
    }
    if (originMoved || birthMoved || (sexChanged && origin.type === 'birth')) {
      supersede(db, origin, { payload, on: nowOrigin }, input);
    }

    const reason = input.reason?.trim();
    const note = appendEvent(db, {
      animal_id: id,
      type: 'note',
      occurred_on: input.asOf,
      date_precision: 'day',
      payload: {
        text: `Details corrected. ${changes.join('. ')}${reason ? `. Reason: ${reason}` : ''}`,
      },
      provenance: input.provenance,
    });
    rebuildAnimals(db, { asOf: input.asOf, animalIds: [...touched] });
    return { note_event_id: note.id };
  }).immediate();
}

/** assertDatePrecision, with a refusal landing on this form's own field. */
function assertDate(d: { on: string; precision: DatePrecision }, onField: string, precisionField: string): void {
  if (!d.precision) {
    throw new RegistryError(
      'precision_not_defaulted',
      'a date was given without its precision. Precision is never defaulted.',
      precisionField,
    );
  }
  try {
    assertDatePrecision({ occurred_on: d.on, date_precision: d.precision });
  } catch (e) {
    if (!(e instanceof RegistryError)) throw e;
    throw new RegistryError(e.code, e.message, e.field === 'date_precision' ? precisionField : onField);
  }
}

/** Replace one event, keeping everything about it that is not being corrected. */
function supersede(
  db: Db,
  old: RegistryEvent,
  next: { id?: string; payload: Record<string, unknown>; on?: { on: string; precision: DatePrecision } },
  input: CorrectAnimalInput,
): void {
  const on = next.on ?? { on: old.occurred_on, precision: old.date_precision };
  const override: OverrideRecord | null =
    old.override_checks.length > 0 ? { checks: [...old.override_checks], reason: old.override_reason } : null;
  appendEvent(db, {
    id: next.id,
    animal_id: old.animal_id,
    type: old.type,
    occurred_on: on.on,
    // An hour is only meaningful on the day it was recorded against.
    occurred_time: on.on === old.occurred_on && on.precision === 'day' ? old.occurred_time : null,
    date_precision: on.precision,
    payload: next.payload,
    override,
    provenance: input.provenance,
    supersedes_id: old.id,
  });
}
