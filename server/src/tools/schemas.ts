// Every tool the assistant is offered, and nothing that opens a database.
//
// REAL RECORDS ONLY. This list used to hold a second farm: seeded sample
// animals, vendors, deliveries and feed, wired in beside the registry. The model
// chose between them on wording, so "how much milk was delivered?" was answered
// from invented vendors on the farm's own app. schemas.test.ts pins the names.
//
// Kept apart from index.ts, which binds the executors to the database singleton,
// so a test can read the list without reaching ../db (see db-guard.ts).

import { FARM_READ_TOOLS, FARM_WRITE_TOOLS } from './farmSchemas';
import { REGISTRY_READ_TOOLS } from './registryReads';
import { SALES_READ_TOOLS } from './salesReads';

export interface ToolSchema {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

const READ_TOOLS: ToolSchema[] = [...REGISTRY_READ_TOOLS, ...SALES_READ_TOOLS, ...FARM_READ_TOOLS];

/** Confirmation-gated. Registry records are entered on the screens, never here. */
const WRITE_TOOLS: ToolSchema[] = [...FARM_WRITE_TOOLS];

export const ASSISTANT_TOOLS: ToolSchema[] = [...READ_TOOLS, ...WRITE_TOOLS];
export const READ_TOOL_NAMES = new Set(READ_TOOLS.map((t) => t.name));
export const WRITE_TOOL_NAMES = new Set(WRITE_TOOLS.map((t) => t.name));
