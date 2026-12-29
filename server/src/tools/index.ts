import type { ReadToolResult, ToolError } from '@dairy/shared';
import { db, farmEventExists } from '../db';
import { FARM_READ_EXECUTORS } from './farmReads';
import type { WriteExecutor } from './farmWrites';
import { FARM_WRITE_EXECUTORS } from './farmWrites';
import { guardSerial, registryReadExecutors } from './registryReads';
import { salesReadExecutors } from './salesReads';

export type { ToolSchema } from './schemas';
export { ASSISTANT_TOOLS, READ_TOOL_NAMES, WRITE_TOOL_NAMES } from './schemas';

export function isToolError(x: unknown): x is ToolError {
  return !!x && typeof x === 'object' && 'error' in (x as object);
}

/**
 * ID-integrity guard (spec 4.3): before executing ANY tool, validate that every
 * serial / event_id referenced in the args exists. On failure, returns a
 * structured ToolError so the model can self-correct -- the tool never runs.
 * Buyer ids are checked by the sales tools themselves.
 */
export function guardIds(args: Record<string, unknown>): ToolError | null {
  const serialErr = guardSerial(db, args);
  if (serialErr) return serialErr;
  // flag_anomaly's target (Cycle 5). Same contract as the serial above.
  if (typeof args.event_id === 'string' && args.event_id) {
    if (!farmEventExists(args.event_id)) {
      return { error: 'unknown_farm_event', event_id: args.event_id };
    }
  }
  return null;
}

/** The one place the registry and sales tools reach the singleton. Both take a
 * handle throughout so their tests can run on an `:memory:` fixture herd, and so
 * `npm test` never opens dairy.db -- see registryReads.ts's header. */
export const READ_EXECUTORS: Record<string, (args: Record<string, unknown>) => ReadToolResult> = {
  ...FARM_READ_EXECUTORS,
  ...registryReadExecutors(db),
  ...salesReadExecutors(db),
};
export const WRITE_EXECUTORS: Record<string, WriteExecutor> = { ...FARM_WRITE_EXECUTORS };
