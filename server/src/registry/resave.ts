// Saving a milking, a dispatch or a payroll run that is already on record.
//
// Each is corrected by saving the whole sheet again, so most of the rows in that
// save are ones nobody touched. Two rules follow, and all three record tables
// (registry_milkings, registry_dispatches, registry_wage_periods) use them:
//
//   1. What the request does not mention is kept. Absent is not the same as
//      null: null is somebody clearing a field, absent is somebody not saying.
//   2. A row that comes out identical is not written at all, so it keeps who
//      recorded it, when, and from what source.

/** A field as a request gave it: blank text is a cleared field, absent stays absent. */
export function given(v: string | null | undefined): string | null | undefined {
  return v === undefined ? undefined : v?.trim() || null;
}

/** A given value, or what is already on record, or null for a new row. */
export function keep(given: string | null | undefined, onRecord: string | null | undefined): string | null {
  return given === undefined ? (onRecord ?? null) : given;
}

/** Everything about a row except who wrote it down, when, and from what. */
export function sameFacts<T extends object>(a: T, b: T): boolean {
  const written = new Set(['recorded_by', 'recorded_at', 'source_form']);
  return (Object.keys(a) as (keyof T & string)[]).every((k) => written.has(k) || a[k] === b[k]);
}
