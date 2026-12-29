import Database from 'better-sqlite3';
import path from 'node:path';
import { refuseUnderTestRunner } from './db-guard';
import { preMigrationBackup } from './registry/backup';
import { applyRegistrySchema } from './registry/schema';
import type { FarmEvent, FarmFlagSeverity, IngestedFarmEvent } from '@dairy/shared';

// dairy.db lives next to the server package root (one level up from src once
// running via tsx, this resolves to server/dairy.db).
export const DB_PATH = path.join(__dirname, '..', 'dairy.db');

// dairy.db holds the farm's real records, and loading this module migrates it.
// A test must use a `:memory:` handle; reaching this line from one throws.
refuseUnderTestRunner(DB_PATH, process.env, process.execArgv);

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// RETIRED demo tables. Only seed.ts writes them and nothing reads them; the
// assistant must not be given a tool over them again (tools/schemas.ts).
// Dropping them needs a migration (OPEN-033).
export const SCHEMA = `
CREATE TABLE animals (
  id            TEXT PRIMARY KEY,
  tag           TEXT NOT NULL,
  name          TEXT,
  species       TEXT NOT NULL,
  breed         TEXT,
  status        TEXT NOT NULL,
  date_of_birth TEXT,
  group_name    TEXT
);

CREATE TABLE milkings (
  id           TEXT PRIMARY KEY,
  animal_id    TEXT NOT NULL REFERENCES animals(id),
  date         TEXT NOT NULL,
  session      TEXT NOT NULL,
  yield_litres REAL NOT NULL
);
CREATE INDEX idx_milkings_date ON milkings(date);
CREATE INDEX idx_milkings_animal ON milkings(animal_id);

CREATE TABLE feed_inventory (
  id                   TEXT PRIMARY KEY,
  feed_type            TEXT NOT NULL,
  quantity_kg          REAL NOT NULL,
  daily_consumption_kg REAL NOT NULL,
  reorder_threshold_kg REAL NOT NULL
);

CREATE TABLE health_events (
  id            TEXT PRIMARY KEY,
  animal_id     TEXT NOT NULL REFERENCES animals(id),
  date          TEXT NOT NULL,
  type          TEXT NOT NULL,
  notes         TEXT,
  next_due_date TEXT
);

-- Vendor / sales domain (Cycle 2 multi-agent; see docs/records/MULTI_AGENT.md).
-- deliveries and milkings are deliberately NOT linked by a foreign key: they
-- belong to different domains.
CREATE TABLE vendors (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  contact         TEXT,
  price_per_litre REAL NOT NULL,
  status          TEXT NOT NULL
);

CREATE TABLE deliveries (
  id              TEXT PRIMARY KEY,
  vendor_id       TEXT NOT NULL REFERENCES vendors(id),
  date            TEXT NOT NULL,
  litres          REAL NOT NULL,
  price_per_litre REAL NOT NULL,
  paid            INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_deliveries_date ON deliveries(date);
CREATE INDEX idx_deliveries_vendor ON deliveries(vendor_id);
`;

// ---------------------------------------------------------------------------
// Farm event ingestion (Cycle 4; see docs/records/FARM_EVENTS.md).
//
// Deliberately NOT part of SCHEMA and NOT in resetSchema()'s DROP list. Two
// reasons: `npm run seed -w server` would otherwise wipe every ingested event,
// and the Cycle 3 regression suite calls seed() in beforeEach -- which would
// truncate farm data mid-run. IF NOT EXISTS lets this be applied at module
// load, independent of whether the dairy tables have ever been seeded (so
// ingestion works against an unseeded DB, unlike the agent endpoints).
//
// No foreign key to any dairy table. Rows are correlated to each other by
// source_event_id (the Frigate event id that both webhooks carry); that column
// is indexed but deliberately NOT unique -- Frigate sends new/update/end for
// one id, and a single Double Take POST can carry several faces.
// ---------------------------------------------------------------------------
export const FARM_SCHEMA = `
CREATE TABLE IF NOT EXISTS farm_events (
  id              TEXT PRIMARY KEY,
  source          TEXT NOT NULL CHECK (source IN ('frigate','double_take')),
  source_event_id TEXT,
  is_synthetic    INTEGER NOT NULL DEFAULT 0,
  camera_id       TEXT NOT NULL,
  zone            TEXT,
  event_type      TEXT NOT NULL CHECK (
                    event_type IN ('detection','face_match','unknown_cluster')
                  ),
  identity        TEXT,
  confidence      REAL,
  occurred_at     TEXT NOT NULL,
  ingested_at     TEXT NOT NULL,
  snapshot_ref    TEXT,
  raw_payload     TEXT NOT NULL,
  -- Classification (Cycle 5; see docs/records/FARM_MONITOR.md). Additive and all
  -- nullable/defaulted, so an ingested row is valid with none of them set.
  -- NOTE: because this table is CREATE TABLE IF NOT EXISTS, adding columns
  -- here does NOT alter a dairy.db that already has the table -- the local
  -- table must be dropped so this runs fresh (docs/records/FARM_MONITOR.md Decision 2).
  -- flag_severity is 'notable' | 'urgent', enforced by TypeScript types and the
  -- flag_anomaly input_schema enum rather than a CHECK: per docs/records/FARM_EVENTS.md
  -- Decision 3, CHECKs here are reserved for webhook bodies arriving from
  -- outside the process. These values come from our own classifier or from a
  -- model already constrained by a tool schema.
  classified_at   TEXT,                        -- ISO-8601 UTC; NULL = unexamined
  flagged         INTEGER NOT NULL DEFAULT 0,
  flag_severity   TEXT,
  flag_reason     TEXT
);
CREATE INDEX IF NOT EXISTS idx_farm_events_occurred_at ON farm_events(occurred_at);
CREATE INDEX IF NOT EXISTS idx_farm_events_zone        ON farm_events(zone);
CREATE INDEX IF NOT EXISTS idx_farm_events_identity    ON farm_events(identity);
CREATE INDEX IF NOT EXISTS idx_farm_events_source_ref  ON farm_events(source_event_id);
`;

// Applied at module load: idempotent, and every farm code path needs the table
// to exist regardless of seed state.
db.exec(FARM_SCHEMA);

// ---------------------------------------------------------------------------
// Animal registry (see docs/records/REGISTRY.md). Migration-managed via
// `PRAGMA user_version`, unlike the two consts above -- registry tables hold
// real, unrecoverable records and are expected to change at steps 3, 4 and 5,
// which is exactly what `CREATE TABLE IF NOT EXISTS` cannot express.
//
// Order-independent with respect to FARM_SCHEMA above: the two touch disjoint
// tables and FARM_SCHEMA is re-appliable, so either order converges to the same
// schema and the same user_version.
//
// Registry tables are deliberately ABSENT from resetSchema()'s DROP list and
// from SCHEMA -- asserted by registry.schema.test.ts, because seed() drops
// everything in SCHEMA and the regression suite calls seed() in beforeEach.
//
// `beforeMigrate` snapshots dairy.db to server/backups/ before any migration
// touches it, and REFUSES TO MIGRATE if that snapshot cannot be written (see
// registry/backup.ts). This is the one place the hook is wired: migrations run
// at module load, so a pending one fires the moment anything imports this file
// -- including a one-off script -- and migration 2 already rebuilds the event
// log by create-copy-drop-rename. Only the file singleton gets the hook; every
// `:memory:` handle in the test suite calls applyRegistrySchema with no options.
// ---------------------------------------------------------------------------
applyRegistrySchema(db, { beforeMigrate: (pending) => preMigrationBackup(db, pending) });

/** Drop everything and recreate the schema. Used by the seed script.
 * Deliberately does NOT touch farm_events -- see FARM_SCHEMA above. */
export function resetSchema(): void {
  db.exec(`
    DROP TABLE IF EXISTS deliveries;
    DROP TABLE IF EXISTS vendors;
    DROP TABLE IF EXISTS milkings;
    DROP TABLE IF EXISTS health_events;
    DROP TABLE IF EXISTS feed_inventory;
    DROP TABLE IF EXISTS animals;
  `);
  db.exec(SCHEMA);
}

// ---------------------------------------------------------------------------
// Farm event helpers (Cycle 4). farm_events.is_synthetic is stored as 0/1 in
// SQLite; toFarmEvent() normalizes it to the boolean the FarmEvent type
// expects.
// ---------------------------------------------------------------------------

type FarmEventRow = Omit<FarmEvent, 'is_synthetic' | 'flagged'> & {
  is_synthetic: number;
  flagged: number;
};

function toFarmEvent(row: FarmEventRow): FarmEvent {
  return { ...row, is_synthetic: !!row.is_synthetic, flagged: !!row.flagged };
}

/** Insert one normalized farm event. Throws on a CHECK violation -- the caller
 * (farm/routes.ts) catches that and maps it to a 400 rather than a 500.
 *
 * Takes an IngestedFarmEvent, not a FarmEvent: the classification columns are
 * left to their DB defaults (classified_at NULL, flagged 0) so ingestion stays
 * entirely unaware of Cycle 5. */
export function insertFarmEvent(e: IngestedFarmEvent): void {
  db.prepare(
    `INSERT INTO farm_events
       (id, source, source_event_id, is_synthetic, camera_id, zone, event_type,
        identity, confidence, occurred_at, ingested_at, snapshot_ref, raw_payload)
     VALUES
       (@id, @source, @source_event_id, @is_synthetic, @camera_id, @zone, @event_type,
        @identity, @confidence, @occurred_at, @ingested_at, @snapshot_ref, @raw_payload)`,
  ).run({ ...e, is_synthetic: e.is_synthetic ? 1 : 0 });
}

/** Insert several events in one transaction (one Double Take POST can carry
 * multiple faces, and either all of them land or none do). */
export function insertFarmEvents(events: IngestedFarmEvent[]): void {
  const tx = db.transaction((batch: IngestedFarmEvent[]) => {
    for (const e of batch) insertFarmEvent(e);
  });
  tx(events);
}

/** Every farm event, oldest first. Used by the verification script, which
 * resets the table per scenario so this stays a small result set. */
export function allFarmEvents(): FarmEvent[] {
  const rows = db
    .prepare(`SELECT * FROM farm_events ORDER BY occurred_at ASC, id ASC`)
    .all() as FarmEventRow[];
  return rows.map(toFarmEvent);
}

/** Farm events in [from, to), oldest first, without the raw payload: the
 * Farm Monitor screen's read (farm/monitorRoutes.ts). */
export function farmEventsBetween(fromIso: string, toIso: string): Omit<FarmEvent, 'raw_payload'>[] {
  const rows = db
    .prepare(
      `SELECT * FROM farm_events WHERE occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at ASC, id ASC`,
    )
    .all(fromIso, toIso) as FarmEventRow[];
  return rows.map((r) => {
    const { raw_payload: _omit, ...rest } = toFarmEvent(r);
    return rest;
  });
}

/** Farm events for one camera, oldest first (used by the absence assertions in
 * the camera-dropout scenario). */
export function farmEventsForCamera(cameraId: string): FarmEvent[] {
  const rows = db
    .prepare(
      `SELECT * FROM farm_events WHERE camera_id = ? ORDER BY occurred_at ASC, id ASC`,
    )
    .all(cameraId) as FarmEventRow[];
  return rows.map(toFarmEvent);
}

export function countFarmEvents(): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM farm_events`).get() as { n: number };
  return row.n;
}

/** Delete every farm event. How verify.ts scopes itself to one scenario at a
 * time against the shared dev DB (Decision 6 in docs/records/FARM_EVENTS.md) -- there
 * is no separate test database file.
 *
 * Cycle 5 makes this load-bearing beyond verification: per docs/records/FARM_MONITOR.md
 * Decision 2, ANY classification-aware population calls this before each
 * scenario, because UNKNOWN_CLUSTER_A1 appears in two scenarios and a shared
 * table corrupts every recurrence count. */
export function resetFarmEvents(): void {
  db.exec(`DELETE FROM farm_events;`);
}

// ---------------------------------------------------------------------------
// Farm event classification (Cycle 5; see docs/records/FARM_MONITOR.md).
// ---------------------------------------------------------------------------

/** Id-integrity check for flag_anomaly's event_id, so guardIds() can reject an unknown id before execution. */
export function farmEventExists(id: string): boolean {
  const row = db
    .prepare(`SELECT 1 AS x FROM farm_events WHERE id = ?`)
    .get(id) as { x: number } | undefined;
  return !!row;
}

export function getFarmEventById(id: string): FarmEvent | undefined {
  const row = db.prepare(`SELECT * FROM farm_events WHERE id = ?`).get(id) as
    | FarmEventRow
    | undefined;
  return row ? toFarmEvent(row) : undefined;
}

/** Farm events in an inclusive-start / exclusive-end instant range, optionally
 * narrowed by zone and/or identity. Bounds are ISO-8601 UTC strings compared
 * lexicographically -- safe because every timestamp in this column is written
 * by isoToIso()/epochSecondsToIso() in canonical `...Z` form. */
export function farmEventsInRange(scope: {
  startIso: string;
  endIso: string;
  zone?: string;
  identity?: string;
}): FarmEvent[] {
  const clauses = ['occurred_at >= ?', 'occurred_at < ?'];
  const params: unknown[] = [scope.startIso, scope.endIso];
  if (scope.zone) {
    clauses.push('zone = ?');
    params.push(scope.zone);
  }
  if (scope.identity) {
    clauses.push('identity = ?');
    params.push(scope.identity);
  }
  const rows = db
    .prepare(
      `SELECT * FROM farm_events
       WHERE ${clauses.join(' AND ')}
       ORDER BY occurred_at ASC, id ASC`,
    )
    .all(...params) as FarmEventRow[];
  return rows.map(toFarmEvent);
}

/**
 * How many times this identity was already seen, in the same `event_type`,
 * strictly BEFORE the given instant and no earlier than `windowStartIso`.
 *
 * The window is event-relative, not now-relative (docs/records/FARM_MONITOR.md Decision 3):
 * the caller derives windowStartIso from the event's own occurred_at, which is
 * what makes a classification pass reproducible whenever it runs.
 *
 * Ties on occurred_at break by id so an event never counts itself and two rows
 * sharing an instant still get distinct occurrence numbers -- one Double Take
 * POST can carry several faces at the same timestamp.
 */
export function countPriorSightings(scope: {
  identity: string;
  eventType: FarmEvent['event_type'];
  occurredAt: string;
  id: string;
  windowStartIso: string;
}): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM farm_events
       WHERE identity = ?
         AND event_type = ?
         AND occurred_at >= ?
         AND (occurred_at < ? OR (occurred_at = ? AND id < ?))`,
    )
    .get(
      scope.identity,
      scope.eventType,
      scope.windowStartIso,
      scope.occurredAt,
      scope.occurredAt,
      scope.id,
    ) as { n: number };
  return row.n;
}

/**
 * The single write path for a classification verdict -- no approval card, no
 * PendingWrite. classifyEvent() calls this directly for automatic flags, and
 * flag_anomaly's WRITE_EXECUTOR calls it for the human-approved manual
 * override (docs/records/FARM_MONITOR.md Decision 6).
 *
 * Last-write-wins: there is deliberately no flag history and no unflagging
 * path in this cycle. A routine verdict clears the flag columns but still
 * stamps classified_at, so "examined and fine" stays distinguishable from
 * "never examined".
 */
export function setFarmEventFlag(scope: {
  id: string;
  severity: FarmFlagSeverity | null;
  reason: string | null;
  classifiedAt: string;
}): number {
  const flagged = scope.severity ? 1 : 0;
  const info = db
    .prepare(
      `UPDATE farm_events
          SET classified_at = @classified_at,
              flagged       = @flagged,
              flag_severity = @flag_severity,
              flag_reason   = @flag_reason
        WHERE id = @id`,
    )
    .run({
      id: scope.id,
      classified_at: scope.classifiedAt,
      flagged,
      flag_severity: flagged ? scope.severity : null,
      flag_reason: flagged ? scope.reason : null,
    });
  return info.changes;
}
