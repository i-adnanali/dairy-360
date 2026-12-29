import assert from 'node:assert';
import { test } from 'node:test';

import { cleanHerd } from '../registry/fixtures';
import { ASSISTANT_TOOLS } from '../tools/schemas';
import { buildRegistryCatalog } from './catalog';
import { buildSystemPrompt } from './systemPrompt';

const TODAY = '2026-12-28';
const EMPTY = { animalCount: 0, animalLines: [] };

test('the instructions carry no sample herd, vendors or feed', () => {
  const prompt = buildSystemPrompt(TODAY, EMPTY);
  assert.doesNotMatch(prompt, /\bdemo\b|fixture|vendor|Kundi|Nili|animal_0|Al-Karam/i);
});

test('every tool the instructions name is one the assistant has', () => {
  const offered = new Set(ASSISTANT_TOOLS.map((t) => t.name));
  const named = buildSystemPrompt(TODAY, EMPTY).match(/\b(?:get|list|search|summarize|log|add|update|schedule|register|record|mark)_[a-z_]+/g) ?? [];
  assert.ok(named.length > 0);
  assert.deepEqual([...new Set(named)].filter((n) => !offered.has(n)), []);
});

test('an empty herd is stated as no records yet', () => {
  const prompt = buildSystemPrompt(TODAY, EMPTY);
  assert.match(prompt, /NONE YET/);
  // An empty health board is what no animals looks like, not good news.
  assert.match(prompt, /never "all clear"/);
});

test('real animals are listed by serial', () => {
  const db = cleanHerd();
  const catalog = buildRegistryCatalog(db);
  const prompt = buildSystemPrompt(TODAY, catalog);
  assert.ok(catalog.animalCount > 0);
  for (const line of catalog.animalLines) assert.ok(prompt.includes(line), line);
  db.close();
});

test('milk that left the farm is pointed at the dispatch records', () => {
  const prompt = buildSystemPrompt(TODAY, EMPTY);
  for (const tool of ['list_buyers', 'get_buyer_balance', 'get_dispatches', 'get_milk_reconciliation']) {
    assert.ok(prompt.includes(tool), tool);
  }
});

test('feed and wages are named as things it cannot read', () => {
  const prompt = buildSystemPrompt(TODAY, EMPTY);
  assert.match(prompt, /CANNOT READ/);
  assert.match(prompt, /feed stock/i);
  assert.match(prompt, /wages/i);
  assert.match(prompt, /attendance and absence are not recorded/i);
});

test('"the last 7 days" is given as dates, so it is never eight', () => {
  assert.match(buildSystemPrompt('2027-01-03', EMPTY), /2026-12-28 to 2027-01-03/);
});
