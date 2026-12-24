// Animal registry -- the week sheet: seven days of dispatch on one page.
//
// The same rows as the session sheet (dispatch.ts), read across a week and
// saved figure by figure. It exists because milk is often written up days
// later, and one buyer's litres arrive after everyone else's.
//
// ONE RULE DIFFERS, AND ONLY HERE: a session may be saved with a regular buyer
// still unanswered. Nothing is lost by it, because an unanswered buyer has no
// row and so stays counted as missing (`SessionCompleteness`) on the sheet, on
// Today and in Check until somebody answers. The session sheet keeps refusing.

import { activeOn, allDestinations, allPrices, expectedIn, priceInForce } from './destinations';
import { saveDispatchSession } from './dispatch';
import { RegistryError } from './errors';
import { balances } from './ledger';
import { addDays } from './reproduction';
import type { DispatchEntryInput } from './dispatch';
import type { Db } from './schema';
import type { DestinationRow, DispatchRow, DispatchStatus, MilkingSession, Provenance } from './types';
import { MILKING_SESSIONS } from './types';

const DAYS = 7;
/** How far back, and over how many figures, "usual" looks. */
const USUAL_DAYS = 60;
const USUAL_FIGURES = 14;

export interface WeekSession {
  occurred_on: string;
  session: MilkingSession;
}

export interface WeekCell extends WeekSession {
  /** Buying on that day at all. False closes the cell. */
  active: boolean;
  /** A regular buyer in this session: no answer is a gap. */
  expected: boolean;
  /** Null when nobody has answered. */
  status: DispatchStatus | null;
  litres: number | null;
  reason: string | null;
  /** The price it was sold at once saved; until then the one in force that day. */
  price_minor: number | null;
  price_unit_litres: number | null;
}

export interface WeekRow {
  destination_id: string;
  name: string;
  kind: DestinationRow['kind'];
  billable: boolean;
  standing: boolean;
  /** The middle of their recent figures per session, to question a slip against. */
  usual: Record<MilkingSession, number | null>;
  /** What they owe now, this week included. Null for someone who is never billed. */
  balance_minor: number | null;
  /** One per session, in the order of `sessions`. */
  cells: WeekCell[];
}

export interface DispatchWeek {
  from_on: string;
  to_on: string;
  sessions: WeekSession[];
  rows: WeekRow[];
}

/** The middle figure: a single slip of the decimal does not move it. */
function median(figures: number[]): number | null {
  if (figures.length === 0) return null;
  const sorted = [...figures].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 100) / 100;
}

/** The seven days ending on `to`. */
export function dispatchWeek(db: Db, to: string): DispatchWeek {
  // The round trip refuses 30 February, which JavaScript reads as 2 March.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to) || Number.isNaN(Date.parse(to)) || addDays(to, 0) !== to) {
    throw new RegistryError('invalid_payload', `to must be YYYY-MM-DD, got '${to}'`, 'to');
  }
  const from = addDays(to, 1 - DAYS);
  const sessions: WeekSession[] = Array.from({ length: DAYS }, (_, i) => addDays(from, i)).flatMap(
    (occurred_on) => MILKING_SESSIONS.map((session) => ({ occurred_on, session })),
  );

  const recent = db
    .prepare(`SELECT * FROM registry_dispatches WHERE occurred_on BETWEEN ? AND ? ORDER BY occurred_on DESC`)
    .all(addDays(to, -USUAL_DAYS), to) as DispatchRow[];
  const saved = new Map(recent.map((r) => [`${r.destination_id} ${r.occurred_on} ${r.session}`, r]));
  const usual = (id: string, session: MilkingSession) =>
    median(
      recent
        .filter((r) => r.destination_id === id && r.session === session && r.status === 'taken')
        .slice(0, USUAL_FIGURES)
        .map((r) => r.litres ?? 0),
    );
  // Before the first record nothing is owed, the same rule Check and Today use.
  const first = db.prepare(`SELECT MIN(occurred_on) AS on_ FROM registry_dispatches`).get() as { on_: string | null };
  const prices = allPrices(db);
  const owed = new Map(balances(db).map((b) => [b.destination_id, b.balance_minor]));

  const rows = allDestinations(db)
    .filter((d) => sessions.some((s) => activeOn(d, s.occurred_on)))
    .map((d): WeekRow => {
      const agreed = prices.filter((p) => p.destination_id === d.id);
      return {
        destination_id: d.id,
        name: d.name,
        kind: d.kind,
        billable: d.billable,
        standing: d.standing,
        usual: { morning: usual(d.id, 'morning'), evening: usual(d.id, 'evening') },
        balance_minor: owed.get(d.id) ?? null,
        cells: sessions.map((s): WeekCell => {
          const active = activeOn(d, s.occurred_on);
          const row = saved.get(`${d.id} ${s.occurred_on} ${s.session}`);
          const price =
            row && row.price_minor !== null ? row : d.billable ? priceInForce(agreed, s.occurred_on) : null;
          return {
            ...s,
            active,
            expected: active && expectedIn(d, s.session) && s.occurred_on >= (first.on_ ?? ''),
            status: row?.status ?? null,
            litres: row?.litres ?? null,
            reason: row?.reason ?? null,
            price_minor: price?.price_minor ?? null,
            price_unit_litres: price?.price_unit_litres ?? null,
          };
        }),
      };
    });

  return {
    from_on: from,
    to_on: to,
    sessions,
    // Regular buyers first; the sort is stable, so each group stays by name.
    rows: rows.sort((a, b) => Number(b.standing) - Number(a.standing)),
  };
}

export interface SaveDispatchWeekInput {
  /** Only what changed: figures not sent are not touched. */
  sessions: (WeekSession & { entries: DispatchEntryInput[]; removed?: string[] })[];
  provenance: Provenance;
}

export interface SaveDispatchWeekResult {
  sessions: number;
  added: number;
  updated: number;
  removed: number;
}

/** Save figures across several sessions. ALL OF THEM OR NONE. */
export function saveDispatchWeek(db: Db, input: SaveDispatchWeekInput): SaveDispatchWeekResult {
  if (!Array.isArray(input.sessions) || input.sessions.length === 0) {
    throw new RegistryError('invalid_payload', 'sessions must be a list with at least one session', 'sessions');
  }
  const seen = new Set<string>();
  for (const s of input.sessions) {
    const key = `${s.occurred_on} ${s.session}`;
    if (seen.has(key)) throw new RegistryError('invalid_payload', `${key} is sent twice`, 'sessions');
    seen.add(key);
  }

  const isSaved = db.prepare(
    `SELECT 1 FROM registry_dispatches WHERE destination_id = ? AND occurred_on = ? AND session = ?`,
  );
  return db.transaction((): SaveDispatchWeekResult => {
    const total = { sessions: input.sessions.length, added: 0, updated: 0, removed: 0 };
    for (const s of input.sessions) {
      const before = Array.isArray(s.entries)
        ? s.entries.filter((e) => isSaved.get(e?.destination_id ?? null, s.occurred_on, s.session)).length
        : 0;
      const r = saveDispatchSession(db, {
        occurred_on: s.occurred_on,
        session: s.session,
        entries: s.entries,
        removed: s.removed,
        provenance: input.provenance,
        allowUnanswered: true,
      });
      total.added += r.written - before;
      total.updated += r.updated;
      total.removed += r.removed;
    }
    return total;
  })();
}
