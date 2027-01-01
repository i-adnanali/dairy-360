import { copyableDays, copyDay, type CopyTarget } from './feed-day-copy';
import { blankFeed, type FeedLine, type FeedRecord } from './feed-model';

const line = (over: Partial<FeedLine> = {}): FeedLine => ({ id: 'old-line', item_id: 'berseem', quantity: null, unit: null, preparation: 'chopped',
  recipients: 'unspecified', animal_ids: [], recipients_confirmed: false, sources: [{ kind: 'crop', ref_id: 'crop' }], purpose: null, notes: 'Mixed', ...over });
const day = (on: string, over: Partial<FeedRecord> = {}): FeedRecord => ({ ...blankFeed(), id: 'd' + on, revision: 3, on, fresh_status: 'given',
  additional_status: 'none', assessment: 'short', notes: 'Rain', source_ref: 'khata p. 4', recorded_by: 'a', source_form: 'recall', lines: [line()], ...over });
const target = (over: Partial<CopyTarget> = {}): CopyTarget => ({ on: '2026-12-10', crops: ['crop'], herd: ['BD-0001', 'BD-0002'], milking: ['BD-0002'],
  purchases: [{ id: 'early', on: '2026-12-01' }, { id: 'late', on: '2026-12-20' }], ...over });

describe('copyableDays', () => {
  it('offers recorded days with feed on them, earlier ones first, nearest first', () => {
    const days = [day('2026-12-12'), day('2026-12-01'), day('2026-12-09'), day('2026-12-08', { lines: [], fresh_status: 'unknown' }), day('2026-12-15')];
    expect(copyableDays(days, '2026-12-10').map((d) => d.on)).toEqual(['2026-12-09', '2026-12-01', '2026-12-12', '2026-12-15']);
  });
  it('never offers the day itself', () => {
    expect(copyableDays([day('2026-12-10')], '2026-12-10')).toEqual([]);
  });
  it('keeps the list short', () => {
    const days = Array.from({ length: 60 }, (_, i) => day(new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10)));
    const offered = copyableDays(days, '2026-12-10');
    expect(offered.length).toBe(14);
    expect(offered[0].on).toBe('2026-10-30');
  });
});

describe('copyDay', () => {
  it('copies what was fed as new lines, and leaves the original alone', () => {
    const from = day('2026-12-09', { lines: [line({ quantity: 5, unit: 'kg', purpose: 'fat' })] });
    const before = structuredClone(from);
    const { draft } = copyDay(from, target());
    expect(draft).toEqual({ fresh_status: 'given', additional_status: 'none', assessment: '', lines: [{
      item_id: 'berseem', quantity: 5, unit: 'kg', preparation: 'chopped', recipients: 'unspecified', animal_ids: [],
      recipients_confirmed: false, sources: [{ kind: 'crop', ref_id: 'crop' }], purpose: 'fat', notes: 'Mixed' }] });
    draft.lines[0].sources.push({ kind: 'other', ref_id: null });
    expect(from).toEqual(before);
  });
  it.each([['none', 'not_applicable'], ['unknown', 'unknown'], ['given', '']])(
    'fresh fodder %s leaves the supply answer as "%s"', (fresh_status, assessment) => {
      expect(copyDay(day('2026-12-09', { fresh_status }), target()).draft.assessment).toBe(assessment);
    });
  it('looks a group up again for the new day, and never carries a confirmation over', () => {
    const { draft, regrouped } = copyDay(day('2026-12-09', { lines: [
      line({ recipients: 'milking', animal_ids: ['BD-0009'], recipients_confirmed: true }),
      line({ recipients: 'herd', animal_ids: ['BD-0009'], recipients_confirmed: true }),
      line({ recipients: 'selected', animal_ids: ['BD-0001', 'BD-0009'], recipients_confirmed: true }),
    ] }), target());
    expect(draft.lines.map((l) => l.animal_ids)).toEqual([['BD-0002'], ['BD-0001', 'BD-0002'], ['BD-0001']]);
    expect(draft.lines.some((l) => l.recipients_confirmed)).toBe(false);
    expect(regrouped).toEqual([
      { index: 0, joined: ['BD-0002'], left: ['BD-0009'] },
      { index: 1, joined: ['BD-0001', 'BD-0002'], left: ['BD-0009'] },
      { index: 2, joined: [], left: ['BD-0009'] },
    ]);
  });
  it('a group that is the same animals has not changed, whatever their order', () => {
    const { regrouped } = copyDay(day('2026-12-09', { lines: [line({ recipients: 'herd', animal_ids: ['BD-0002', 'BD-0001'] }), line()] }), target());
    expect(regrouped).toEqual([]);
  });
  it('drops a source the new day cannot have had, and counts the lines it was dropped from', () => {
    const { draft, dropped } = copyDay(day('2026-12-21', { lines: [
      line({ sources: [{ kind: 'purchase', ref_id: 'late' }, { kind: 'purchase', ref_id: 'early' }] }),
      line({ sources: [{ kind: 'crop', ref_id: 'finished' }] }),
      line({ sources: [{ kind: 'purchased', ref_id: null }, { kind: 'unknown', ref_id: null }] }),
    ] }), target());
    expect(draft.lines.map((l) => l.sources)).toEqual([
      [{ kind: 'purchase', ref_id: 'early' }], [], [{ kind: 'purchased', ref_id: null }, { kind: 'unknown', ref_id: null }],
    ]);
    expect(dropped).toEqual([0, 1]);
  });
});
