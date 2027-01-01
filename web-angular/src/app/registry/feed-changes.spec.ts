import { TestBed } from '@angular/core/testing';
import { feedChanges, revisionLine, type FeedRevision } from './feed-changes';
import { FeedHistory } from './feed-history/feed-history';

const name = (kind: string, id: string) =>
  ({ berseem: 'Berseem', khal: 'Khal', crop: 'Berseem 2026-27', bought: 'purchase of 8 Sep' })[id] ?? `unknown ${kind}`;
const say = (before: object | null, after: object | null) =>
  feedChanges(before, after, name).map((c) => (c.from === null ? `${c.label}: ${c.to}` : `${c.label}: ${c.from} → ${c.to}`));

describe('feedChanges', () => {
  it('lists only what changed, in words and rupees', () => {
    const sale = { id: 's', revision: 1, buyer: 'Buyer A', kanals: 2, rate_minor: null, agreed_on: null, agreed_precision: null, recorded_at: 'a', recorded_by: 'x' };
    expect(say(sale, { ...sale, revision: 2, rate_minor: 3500000, recorded_at: 'b', recorded_by: 'y' })).toEqual([
      'Rate per kanal: not set → Rs 35,000.00',
    ]);
    expect(say(sale, { ...sale, agreed_on: '2026-11-01', agreed_precision: 'month', kanals: 3 })).toEqual([
      'Kanals: 2 → 3', 'Agreed date: not set → Nov 2026',
    ]);
  });
  it('a change of precision alone is a change of date', () => {
    const crop = { sowing_on: '2026-10-01', sowing_precision: 'month' };
    expect(say(crop, { ...crop, sowing_precision: 'day' })).toEqual(['Sowing date: Oct 2026 → 1 Oct 2026']);
  });
  it('names the feed item, and shows quantity and price as they are said', () => {
    const p = { item_id: 'berseem', on: '2026-09-08', quantity: null, unit: null, pricing: 'unknown', basis_price_minor: null, basis_quantity: null, basis_unit: null, goods_minor: null, total_minor: null };
    expect(say(p, { ...p, item_id: 'khal', quantity: 400, unit: 'kg', pricing: 'rate', basis_price_minor: 200000, basis_quantity: 40, basis_unit: 'kg', goods_minor: 2000000, total_minor: 2000000 })).toEqual([
      'Feed item: Berseem → Khal',
      'Quantity: not measured → 400 kg',
      'Pricing: Unknown → Rate',
      'Agreed price: not set → Rs 2,000.00 for 40 kg',
      'Goods total: not set → Rs 20,000.00',
      'Total: not set → Rs 20,000.00',
    ]);
  });
  it('names sacks and what each weighs', () => {
    const p = { quantity: 80, unit: 'kg' };
    expect(say(p, { ...p, sacks: 2, sack_kg: 40 })).toEqual(['Number of sacks: not set → 2', 'Weight of one sack: not set → 40 kg']);
    expect(say({ label: 'Khal', sack_kg: 40 }, { label: 'Khal' })).toEqual(['Weight of one sack: 40 kg → not set']);
  });
  it('a unit without a number is still an unmeasured quantity', () => {
    expect(say({ quantity: null, unit: null }, { quantity: null, unit: 'trolley' })).toEqual([
      'Quantity: not measured → not measured (trolley)',
    ]);
  });
  it('the first entry lists what was recorded, without the blanks', () => {
    expect(say(null, { label: 'Khal', category: 'concentrate', archived: false, notes: null, source_ref: 'khata p. 4' })).toEqual([
      'Name: Khal', 'Category: Concentrate', 'Source reference: khata p. 4',
    ]);
  });
  it('a removal lists what the record held', () => {
    expect(say({ category: 'seed', amount_minor: 50000 }, null)).toEqual(['Category: Seed', 'Amount: Rs 500.00']);
  });
  it('follows a feed line by itself, not by its place', () => {
    const line = (id: string, item_id: string, over: object = {}) => ({ id, item_id, quantity: null, unit: null, preparation: 'unknown',
      recipients: 'unspecified', animal_ids: [], recipients_confirmed: false, sources: [{ kind: 'crop', ref_id: 'crop' }], purpose: null, notes: null, ...over });
    const khal = line('b', 'khal', { sources: [{ kind: 'purchased', ref_id: null }] });
    expect(say({ lines: [line('a', 'berseem'), khal] }, { lines: [{ ...khal, quantity: 5, unit: 'kg', recipients: 'milking', animal_ids: ['BD-0001', 'BD-0002'] }] })).toEqual([
      'Berseem: not measured · from own crop Berseem 2026-27 → removed',
      'Khal: not measured · from purchased stock → 5 kg · from purchased stock · given to milking animals (BD-0001, BD-0002)',
    ]);
    expect(say(null, { lines: [line('a', 'berseem', { sources: [{ kind: 'purchase', ref_id: 'bought' }, { kind: 'unknown', ref_id: null }], preparation: 'chopped', purpose: 'fat', notes: 'wet' })] })).toEqual([
      'Berseem: not measured · from purchase of 8 Sep and an unknown source · chopped · fat · wet',
    ]);
  });
  it('never hides a field it does not know', () => {
    expect(say({ moisture: 'low' }, { moisture: 'high' })).toEqual(['Moisture: low → high']);
  });
});

const revision = (over: Partial<FeedRevision> = {}): FeedRevision => ({ id: 'r1', revision: 2, operation: 'correct', recorded_at: '2026-11-06T13:28:31.389Z',
  before_json: '{"rate_minor":null}', after_json: '{"rate_minor":3500000}',
  provenance: '{"source_form":"direct_entry","recorded_by":"farmer","source_ref":"khata p. 4","observed_by":null}', ...over });

describe('revisionLine', () => {
  it('says who, how, when and from what', () => {
    expect(revisionLine(revision())).toBe('Recorded by farmer · Direct entry · 6 Nov, 18:28 · Revision 2 · Ref khata p. 4');
  });
  it('says there is no reference only when there is none', () => {
    expect(revisionLine(revision({ provenance: '{"recorded_by":"farmer","source_ref":null}' }))).toContain('No source reference');
  });
});

describe('the history panel', () => {
  const show = (inputs: Record<string, unknown>) => {
    const f = TestBed.createComponent(FeedHistory);
    for (const [k, v] of Object.entries({ heading: 'Sale history', name, revisions: null, failed: '', ...inputs })) f.componentRef.setInput(k, v);
    f.detectChanges();
    return { f, text: () => (f.nativeElement.textContent as string).replace(/\s+/g, ' ') };
  };
  it('shows changes in words, never stored code', () => {
    const { text } = show({ revisions: [revision()] });
    expect(text()).toContain('Rate per kanal: not set → changed to Rs 35,000.00');
    expect(text()).toContain('Rs 35,000.00');
    expect(text()).not.toMatch(/[{}"]|rate_minor|3500000/);
  });
  it('says so when a correction changed nothing on the record', () => {
    expect(show({ revisions: [revision({ after_json: '{"rate_minor":null}' })] }).text()).toContain('Nothing in the record itself changed');
  });
  it('is loading only until it fails', () => {
    expect(show({}).text()).toContain('Loading history…');
    const { text } = show({ failed: 'Could not reach the server.' });
    expect(text()).toContain('Could not reach the server.');
    expect(text()).not.toContain('Loading history…');
  });
});

it('a delivery corrected from its month to its first day is a change, and reads as one', () => {
  const month = { on: '2025-11-01', on_precision: 'month' };
  expect(feedChanges(month, { on: '2025-11-01' }, () => '')).toEqual([{ label: 'Date', from: 'Nov 2025', to: '1 Nov 2025' }]);
  expect(feedChanges(null, month, () => '')).toEqual([{ label: 'Date', from: null, to: 'Nov 2025' }]);
});
