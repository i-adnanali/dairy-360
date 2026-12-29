// What the assistant is offered. Pinned by name, because the failure this
// guards was a tool list that quietly held two farms: seeded sample tables next
// to the real registry, so "how much milk was delivered?" was answered from
// invented vendors. A new tool must be added here on purpose.
import assert from 'node:assert';
import { test } from 'node:test';

import { ASSISTANT_TOOLS, READ_TOOL_NAMES, WRITE_TOOL_NAMES } from './schemas';

const REAL_READS = [
  'get_buyer_balance',
  'get_calving_intervals',
  'get_dispatches',
  'get_farm_events',
  'get_milk_reconciliation',
  'get_registry_animal',
  'get_registry_health',
  'get_registry_health_board',
  'get_registry_life_report',
  'list_buyers',
  'list_registry_animals',
  'summarize_daily_activity',
];

test('the assistant reads the real records and nothing else', () => {
  assert.deepEqual([...READ_TOOL_NAMES].sort(), REAL_READS);
});

test('its only write is flagging a camera event', () => {
  assert.deepEqual([...WRITE_TOOL_NAMES], ['flag_anomaly']);
});

test('every offered tool is classed as exactly one of read or write', () => {
  const names = ASSISTANT_TOOLS.map((t) => t.name);
  assert.equal(new Set(names).size, names.length, 'no duplicate tool names');
  assert.deepEqual([...names].sort(), [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort());
});

test('no tool description mentions demo data', () => {
  for (const t of ASSISTANT_TOOLS) assert.doesNotMatch(t.description, /\bdemo\b|fixture/i, t.name);
});
