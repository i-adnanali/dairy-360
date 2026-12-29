// Schemas for the camera tools, apart from their executors: farmReads.ts and
// farmWrites.ts import ../db, and schemas.ts must be readable without it.

import type { ToolSchema } from './schemas';

export const FARM_READ_TOOLS: ToolSchema[] = [
  {
    name: 'get_farm_events',
    description:
      'Camera events (Frigate detections, Double Take face matches, unknown face clusters) over an inclusive range of farm-local dates, optionally filtered by zone or identity. Returns counts by event type and camera plus up to 50 rows with their classification state; tooMany is true when truncated. Read-only: it never classifies or flags anything. Use for "who was at the gate yesterday", "show me unknown faces last week".',
    input_schema: {
      type: 'object',
      required: ['start', 'end'],
      properties: {
        start: { type: 'string', description: 'ISO date YYYY-MM-DD, farm-local' },
        end: { type: 'string', description: 'ISO date YYYY-MM-DD, farm-local' },
        zone: { type: 'string', description: "e.g. 'gate', 'barn', 'yard', 'feed_store'" },
        identity: {
          type: 'string',
          description: "A recognised name or an unknown cluster id",
        },
      },
    },
  },
  {
    name: 'summarize_daily_activity',
    description:
      "Classify and reconcile one farm-local day's camera events. Classifies any not-yet-examined rows, then returns severity counts (routine/notable/urgent), the flagged rows with the rule that fired, and per-camera activity with trailing-silence minutes. A camera with silence_flagged true and control_active true went quiet while others kept reporting -- a possible dropout, though a genuinely quiet camera looks the same. Use for \"anything unusual today\", \"is any camera down\".",
    input_schema: {
      type: 'object',
      required: ['date'],
      properties: {
        date: { type: 'string', description: 'ISO date YYYY-MM-DD, farm-local' },
      },
    },
  },
];

export const FARM_WRITE_TOOLS: ToolSchema[] = [
  {
    name: 'flag_anomaly',
    description:
      'Manually flag one farm event as notable or urgent, with a reason. Confirmation-gated; the system shows a card and writes nothing until the user approves -- do not ask "shall I?" in text, just call with complete arguments. Use to flag something the automatic classification missed, or to correct its severity. Last-write-wins: this overwrites any previous verdict on that event, and there is no way to unflag.',
    input_schema: {
      type: 'object',
      required: ['event_id', 'severity', 'reason'],
      properties: {
        event_id: { type: 'string', description: 'A farm_events id (farm_event_<hex>)' },
        severity: { type: 'string', enum: ['notable', 'urgent'] },
        reason: { type: 'string', description: 'Why this event warrants attention' },
      },
    },
  },
];
