// Animal registry -- domain errors, with a machine-readable code and field.
//
// PURE: no `../db`, no express.
//
// ---------------------------------------------------------------------------
// WHY A CODE AND A FIELD, WHEN THE MESSAGE ALREADY SAYS EVERYTHING
// ---------------------------------------------------------------------------
// The messages are the good part -- they were written to teach an operator what
// to do, and the entry UI is supposed to show them VERBATIM rather than
// rephrasing. But a form also has to put each message next to the input that
// caused it, and doing that from prose means string-matching the message. That
// works right up until someone improves the wording, at which point the
// matching silently stops and the message lands in the wrong place or nowhere.
//
// So: `code` is what a caller branches on, `field` is where the message goes,
// and `message` is the prose, unchanged. `toWire()` is the HTTP shape.
//
// A domain error is NOT a CLI error. CliError (cli.ts) is about arguments --
// missing flags, unparseable values -- and belongs to one transport. These are
// rules about the herd, and they hold whether the caller is a command, a route,
// or a future agent tool.

import type { OverriddenCheck } from './types';

/** Stable identifiers. Callers branch on these; the prose may be reworded. */
export type RegistryErrorCode =
  // --- animals ---
  | 'unknown_animal'
  | 'unknown_dam'
  | 'dam_not_female'
  | 'animal_departed'
  | 'already_departed'
  | 'sex_mismatch'
  | 'not_female'
  // --- events ---
  | 'unknown_event'
  | 'not_a_calving'
  | 'already_superseded'
  | 'no_origin_event'
  | 'already_has_birth'
  | 'inconsistent_pair'
  | 'event_before_origin'
  | 'breeding_precision'
  | 'supersede_type_mismatch'
  // --- calving ---
  | 'near_duplicate_calving'
  | 'self_calf'
  | 'link_requires_live'
  // Link mode: the target has a calving of its own less than a gestation after
  // the proposed birth date, so it would have conceived before it was born.
  // No `allow_*` companion, and deliberately so -- unlike near_duplicate_calving
  // and animal_departed this names something impossible rather than unusual,
  // so there is nothing for an operator to know better about.
  | 'calf_calved_too_soon'
  // --- milk yield (step 4) ---
  //
  // No `allow_*` companion, deliberately. Unlike near_duplicate_calving this
  // names something contradictory rather than unusual: an animal with no open
  // lactation on that date was not producing milk, so the row is either the
  // wrong animal or the wrong date, and both are fixed by correcting the input
  // rather than by insisting.
  | 'no_open_lactation'
  // --- breeding (docs/records/REGISTRY_BREEDING.md) ---
  | 'ambiguous_service'
  | 'early_check'
  | 'check_without_service'
  | 'no_heat_sign'
  | 'heat_after_positive'
  | 'calving_before_window'
  | 'calving_past_extreme'
  // Used when more than one breeding warning fires on one write, so the caller
  // gets them together instead of one refusal per retry (stage 3, Task 4).
  | 'breeding_warnings'
  // A rollout gate on the HTTP route, not a rule about the record, so it has
  // no `allow_*` companion.
  | 'breeding_entry_closed'
  | 'empty_session'
  // --- sales, home use and the ledger (docs/records/REGISTRY_SALES.md) ---
  | 'unknown_destination'
  // Milk kept for the house is a DISPOSITION, not a sale. Pricing it, or paying
  // for it, would put the farm's own milk in somebody's balance.
  | 'not_billable'
  // A billable destination with no price agreement covering the date. Refused
  // rather than defaulted to zero: a free sale is a decision somebody has to
  // have made, and a silent zero is how it gets made by nobody.
  | 'no_price_in_force'
  // A dispatch dated outside the destination's active range -- either the wrong
  // date, or a buyer whose range needs correcting first.
  | 'destination_not_active'
  | 'untouched_standing_destination'
  // --- labour: people, engagements, packages, wages (docs/records/REGISTRY_PAYROLL.md) ---
  | 'unknown_person'
  | 'unknown_engagement'
  // An identifier already belongs to somebody. Case-insensitive, because the
  // whole reason registry_people exists is that free text produced `abdul` and
  // `Abdul` as two people.
  | 'duplicate_identifier'
  // Changing an identifier after records exist would silently orphan every
  // historical `observed_by` that matched it -- the link is BY VALUE, so the
  // value is not free to move. No `allow_*` companion: this names something
  // unrepairable rather than unusual.
  | 'identifier_is_immutable'
  // No package agreement covering the date. Refused rather than defaulted to
  // zero, the same reasoning as no_price_in_force: an unpaid month is a
  // decision somebody has to have made.
  | 'no_term_in_force'
  // A wage period overlapping another on the same engagement. The ONE hard rule
  // in a deliberately loose model -- overlap here is double payment.
  | 'overlapping_wage_period'
  // The same run saved to a different last day would move a saved wage's dates
  // while its amount stays: one month's pay covering two. allow_period_change.
  | 'wage_period_dates_change'
  | 'untouched_permanent_engagement'
  // --- payload / dates ---
  | 'feed_conflict'
  | 'invalid_payload'
  | 'invalid_precision'
  // Dated after today, on something recorded as having happened. No allow_*: it
  // has not happened, so there is nothing for an operator to know better about.
  | 'date_in_future'
  | 'precision_not_defaulted'
  // --- transport ---
  //
  // The one code here that is NOT a rule about the herd. It is about the
  // REQUEST, and it lives in this union anyway because it has to reach a client
  // through the same `{ code, field, message }` wire shape as everything else --
  // a second error vocabulary for one case would mean every caller learning two.
  | 'missing_idempotency_key';

/** One warning among several, as the page gets it. */
export interface WireWarning {
  check: OverriddenCheck;
  message: string;
}

export interface WireError {
  error: RegistryErrorCode;
  /** The input this belongs next to, when there is one. */
  field?: string;
  /** The prose, verbatim. Never rewritten by a transport. */
  message: string;
  /** Every breeding or calving warning that fired, when the write raised any. */
  warnings?: WireWarning[];
}

/**
 * A rule about the herd was broken.
 *
 * Thrown by the domain core (entry.ts, calving.ts, events.ts) and mapped by
 * whichever transport is calling: the CLI prints `message`, an HTTP route
 * returns `toWire()` as a 400.
 */
export class RegistryError extends Error {
  readonly code: RegistryErrorCode;
  readonly field?: string;
  readonly warnings?: WireWarning[];

  constructor(code: RegistryErrorCode, message: string, field?: string, warnings?: WireWarning[]) {
    super(message);
    this.name = 'RegistryError';
    this.code = code;
    this.field = field;
    this.warnings = warnings;
  }

  toWire(): WireError {
    const wire: WireError = this.field !== undefined
      ? { error: this.code, field: this.field, message: this.message }
      : { error: this.code, message: this.message };
    if (this.warnings !== undefined) wire.warnings = this.warnings;
    return wire;
  }
}

/**
 * Calving-specific errors.
 *
 * A subclass rather than a separate hierarchy: it keeps `instanceof
 * CalvingError` working for code that predates the codes, while giving every
 * calving refusal the same wire shape as every other domain refusal. There is
 * no behavioural difference -- the subclass exists for the name in stack traces
 * and for the callers that already narrow on it.
 */
export class CalvingError extends RegistryError {
  constructor(code: RegistryErrorCode, message: string, field?: string, warnings?: WireWarning[]) {
    super(code, message, field, warnings);
    this.name = 'CalvingError';
  }
}

/** True for anything a transport should render as a 400 rather than a 500. */
export function isRegistryError(e: unknown): e is RegistryError {
  return e instanceof RegistryError;
}
