// Who milked, or who handed the milk over, when a saved session is reopened.
//
// One field on the page, one name per row in the record. Reopening used to leave
// the field blank and saving sent that blank, which erased the name on every row.

export interface SessionObserver {
  name: string;
  /** The saved rows do not all carry the same name, so the field shows none. */
  several: boolean;
}

export function observerOn(rows: readonly { observed_by: string | null }[]): SessionObserver {
  const names = [...new Set(rows.map((r) => r.observed_by))];
  return names.length > 1
    ? { name: '', several: true }
    : { name: names[0] ?? '', several: false };
}

/**
 * The request's half: a name is sent, a name that was removed is sent as null,
 * and a field that was blank and still is says nothing, so the server keeps
 * whatever each row has.
 */
export function observerToSend(now: string, opened: string): { observed_by?: string | null } {
  const name = now.trim();
  if (name.length > 0) return { observed_by: name };
  return opened.length > 0 ? { observed_by: null } : {};
}

export const SEVERAL_NAMES =
  'More than one name is saved on this session. Leave this blank to keep them, or enter one name for every row.';
