// Farm monitor write tools (Cycle 5; see docs/records/FARM_MONITOR.md Decision 6).
//
// This is the HUMAN-APPROVAL half of the split write path. flag_anomaly is a
// registered WRITE_EXECUTOR, so stream.ts builds a confirmation card, pauses
// the run, and writes nothing until the user approves.
//
// The AUTOMATIC half never comes through here: classifyEvent() calls
// setFarmEventFlag() in db.ts directly, because a pass over a day's rows must
// not raise a card per row. Two entry points, one UPDATE statement.

import type { FarmFlagSeverity, PendingWrite } from '@dairy/shared';
import { getFarmEventById, setFarmEventFlag } from '../db';
import { farmLocalParts } from '../farm/classify';

export interface WriteExecutor {
  execute: (args: Record<string, unknown>) => unknown;
  buildCard: (toolUseId: string, args: Record<string, unknown>) => PendingWrite;
}

/** Human-readable label for a farm event, for the confirmation card. */
function eventLabel(eventId: string): string {
  const e = getFarmEventById(eventId);
  if (!e) return eventId;
  const { date, minutes } = farmLocalParts(e.occurred_at);
  const pad = (n: number): string => String(n).padStart(2, '0');
  const time = `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  const who = e.identity ? ` — ${e.identity}` : '';
  return `${e.event_type} on ${e.camera_id}${e.zone ? ` (${e.zone})` : ''} at ${date} ${time}${who}`;
}

const SEVERITIES: ReadonlySet<string> = new Set<FarmFlagSeverity>(['notable', 'urgent']);

// --- flag_anomaly -----------------------------------------------------------
// Manual override for something the automatic pass missed, or a correction to
// its severity. Last-write-wins: there is no flag history and no unflagging in
// this cycle (docs/records/FARM_MONITOR.md § What we're NOT doing), so re-flagging the same
// event simply overwrites the previous verdict.
const flagAnomaly: WriteExecutor = {
  execute(args) {
    const eventId = String(args.event_id ?? '');
    const severity = String(args.severity ?? '');
    // guardIds already rejects an unknown event_id before execute; this is a
    // defensive backstop.
    if (!getFarmEventById(eventId)) throw new Error(`unknown farm event: ${eventId}`);
    if (!SEVERITIES.has(severity)) {
      throw new Error(`severity must be 'notable' or 'urgent', got: ${severity}`);
    }
    const reason = String(args.reason ?? '').trim();
    if (!reason) throw new Error('reason is required');

    const changes = setFarmEventFlag({
      id: eventId,
      severity: severity as FarmFlagSeverity,
      reason,
      classifiedAt: new Date().toISOString(),
    });
    return { updated: changes, event_id: eventId, severity, reason };
  },
  buildCard(toolUseId, args) {
    const eventId = String(args.event_id ?? '');
    const severity = String(args.severity ?? '');
    return {
      toolUseId,
      toolName: 'flag_anomaly',
      summary: `Flag ${eventLabel(eventId)} as ${severity}`,
      details: [
        { label: 'Event', value: eventId },
        { label: 'What', value: eventLabel(eventId) },
        { label: 'Severity', value: severity },
        { label: 'Reason', value: String(args.reason ?? '-') },
      ],
    } satisfies PendingWrite;
  },
};

export const FARM_WRITE_EXECUTORS: Record<string, WriteExecutor> = {
  flag_anomaly: flagAnomaly,
};
