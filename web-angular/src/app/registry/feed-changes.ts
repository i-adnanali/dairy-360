// What a saved revision changed, in the words the page uses.
//
// The history panels printed the stored JSON: a rate of Rs 35,000 read as
// `"rate_minor":3500000`, and the one changed field had to be found by eye in
// two blocks of twenty. The stored revision is untouched; this only reads it.

import { feedApproxDate, feedDelivery, feedLabel, feedProvenance } from './feed-format';
import { type FeedLine } from './feed-model';
import { formatMinor } from './money';

export interface FeedRevision {
  id: string;
  operation: string;
  revision: number;
  recorded_at: string;
  before_json: string | null;
  after_json: string | null;
  provenance: string;
}
export interface FeedChange {
  label: string;
  /** Null where there is nothing to compare with: a first entry or a removal lists what it held. */
  from: string | null;
  to: string;
}
/** What the page calls the record behind an id. */
export type FeedNames = (kind: 'item' | 'crop' | 'purchase', id: string) => string;

type Stored = Record<string, unknown>;

/** Said in the revision's own heading, worked out from other fields, or fixed for the record's whole life. */
const NOT_LISTED = new Set([
  'id', 'revision', 'recorded_at', 'recorded_by', 'source_form', 'completeness', 'crop_id', 'sale_id', 'lines',
]);
/** Shown together with the field they belong to. */
const PART_OF: Record<string, string> = {
  unit: 'quantity',
  on_precision: 'on',
  basis_quantity: 'basis_price_minor',
  basis_unit: 'basis_price_minor',
  sowing_precision: 'sowing_on',
  cutting_start_precision: 'cutting_start_on',
  cutting_end_precision: 'cutting_end_on',
  agreed_precision: 'agreed_on',
};
const LABELS: Record<string, string> = {
  label: 'Name',
  item_id: 'Feed item',
  acreage: 'Acres',
  on: 'Date',
  sowing_on: 'Sowing date',
  cutting_start_on: 'Cutting start date',
  cutting_end_on: 'Cutting end date',
  agreed_on: 'Agreed date',
  sacks: 'Number of sacks',
  sack_kg: 'Weight of one sack',
  basis_price_minor: 'Agreed price',
  goods_minor: 'Goods total',
  transport_minor: 'Transport',
  other_minor: 'Other charges',
  total_minor: 'Total',
  amount_minor: 'Amount',
  rate_minor: 'Rate per kanal',
  fresh_status: 'Fresh fodder',
  additional_status: 'Additional feed',
  assessment: 'Fresh-fodder supply',
  source_ref: 'Source reference',
};
/** Stored choices; everything else is somebody's own words and is shown as typed. */
const CHOICES = new Set(['category', 'status', 'pricing', 'fresh_status', 'additional_status', 'assessment', 'method']);

function quantity(r: { quantity?: unknown; unit?: unknown }): string {
  if (r.quantity === null || r.quantity === undefined) return r.unit ? `not measured (${r.unit})` : 'not measured';
  return r.unit ? `${r.quantity} ${r.unit}` : String(r.quantity);
}

function value(r: Stored, key: string, name: FeedNames): string {
  const v = r[key];
  if (key === 'quantity') return quantity(r);
  if (v === null || v === undefined || v === '') return 'not set';
  if (key === 'item_id') return name('item', String(v));
  if (key === 'on') return feedDelivery({ on: String(v), on_precision: r['on_precision'] as string | null });
  if (key.endsWith('_on')) return feedApproxDate(String(v), r[key.replace(/_on$/, '_precision')] as string | null);
  if (key === 'basis_price_minor') return `${formatMinor(Number(v))} for ${r['basis_quantity']} ${r['basis_unit']}`;
  if (key === 'sack_kg') return `${v} kg`;
  if (key.endsWith('_minor')) return formatMinor(Number(v));
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (CHOICES.has(key)) return feedLabel(String(v));
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** Nothing was said about it, so a first entry has nothing to list. */
function blank(r: Stored, key: string): boolean {
  const v = r[key];
  if (key === 'quantity' && r['unit']) return false;
  return v === null || v === undefined || v === '' || v === false
    || ((key === 'transport_minor' || key === 'other_minor') && v === 0);
}

function source(s: FeedLine['sources'][number], name: FeedNames): string {
  if (s.kind === 'crop') return 'own crop ' + name('crop', s.ref_id ?? '');
  if (s.kind === 'purchase') return name('purchase', s.ref_id ?? '');
  return s.kind === 'purchased' ? 'purchased stock' : s.kind === 'unknown' ? 'an unknown source' : 'another source';
}
function line(l: FeedLine, name: FeedNames): string {
  return [
    quantity(l),
    l.sources.length ? 'from ' + l.sources.map((s) => source(s, name)).join(' and ') : '',
    l.recipients === 'unspecified' ? '' : `for ${feedLabel(l.recipients === 'milking' ? 'milking_group' : l.recipients === 'herd' ? 'whole_herd' : 'selected_animals')} (${l.animal_ids.join(', ')})`,
    l.preparation === 'unknown' ? '' : feedLabel(l.preparation).toLowerCase(),
    l.purpose ?? '',
    l.notes ?? '',
  ].filter(Boolean).join(' · ');
}
function lineChanges(before: FeedLine[] | null, after: FeedLine[] | null, name: FeedNames): FeedChange[] {
  if (!before || !after)
    return (after ?? before ?? []).map((l) => ({ label: name('item', l.item_id), from: null, to: line(l, name) }));
  const out: FeedChange[] = [];
  for (const old of before) {
    const now = after.find((l) => l.id === old.id);
    const label = name('item', old.item_id);
    const from = line(old, name);
    if (!now) out.push({ label, from, to: 'removed' });
    else if (now.item_id !== old.item_id)
      out.push({ label: 'Feed line', from: `${label} · ${from}`, to: `${name('item', now.item_id)} · ${line(now, name)}` });
    else if (line(now, name) !== from) out.push({ label, from, to: line(now, name) });
  }
  for (const l of after)
    if (!before.some((old) => old.id === l.id))
      out.push({ label: name('item', l.item_id), from: 'not listed', to: line(l, name) });
  return out;
}

/** The fields that differ between two saved states; for a first entry or a removal, what the record held. */
export function feedChanges(before: object | null, after: object | null, name: FeedNames): FeedChange[] {
  const old = before as Stored | null;
  const now = after as Stored | null;
  const held = now ?? old;
  if (!held) return [];
  const keys = new Set([...Object.keys(held), ...Object.keys(old ?? {})].map((k) => PART_OF[k] ?? k));
  const out: FeedChange[] = [];
  for (const key of keys) {
    if (NOT_LISTED.has(key)) continue;
    const label = LABELS[key] ?? feedLabel(key);
    if (!old || !now) {
      if (!blank(held, key)) out.push({ label, from: null, to: value(held, key, name) });
      continue;
    }
    const from = value(old, key, name);
    const to = value(now, key, name);
    if (from !== to) out.push({ label, from, to });
  }
  const lines = (r: Stored | null) => (r ? ((r['lines'] ?? []) as FeedLine[]) : null);
  return [...out, ...lineChanges(lines(old), lines(now), name)];
}

function parsed(json: string | null): Stored | null {
  return json ? (JSON.parse(json) as Stored) : null;
}
export function revisionChanges(r: FeedRevision, name: FeedNames): FeedChange[] {
  return feedChanges(parsed(r.before_json), parsed(r.after_json), name);
}
/** Who recorded this revision, how, when and from what: its own, not the current record's. */
export function revisionLine(r: FeedRevision): string {
  return feedProvenance({ ...parsed(r.provenance), recorded_at: r.recorded_at, revision: r.revision });
}
const OPERATIONS: Record<string, string> = { create: 'First recorded', correct: 'Corrected', remove: 'Removed' };
export function revisionName(r: FeedRevision): string {
  return OPERATIONS[r.operation] ?? feedLabel(r.operation);
}
