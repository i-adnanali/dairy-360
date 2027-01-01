import { blankFeed, type FeedDay, type FeedLine, type FeedOverview } from './feed-model';
import { dayExceptions, feedCalendar, feedRows, feedTotal, feedingSummary, totalGaps } from './feed-rows';
import { feedRange } from './feed-format';

const TODAY = '2027-01-01';
const line = (item_id: string, ...kinds: string[]): FeedLine => ({
  item_id, quantity: null, unit: null, preparation: 'unknown', recipients: 'unspecified', animal_ids: [],
  recipients_confirmed: false, sources: kinds.map((kind) => ({ kind, ref_id: kind === 'crop' ? 'berseem-crop' : null })), purpose: null, notes: null,
});
const day = (on: string, assessment: string | null = 'enough', lines: FeedLine[] = [], completeness = 'complete'): FeedDay => ({
  on, summary: assessment === null ? null : { ...blankFeed(), id: on, on, assessment, completeness, lines },
});
const crop = (over: object) => ({ ...blankFeed(), id: 'berseem-crop', label: 'Berseem 2026-27', status: 'cutting', acreage: 3, supply_days: [], ...over });
const bought = (over: object) => ({
  item_id: 'khal', unit: 'kg', quantity: 280, unmeasured: 0, cost_minor: 3260000, unknown_costs: 0,
  latest: { on: '2026-12-28', on_precision: null, quantity: 40 }, ...over,
});
const range = (over: Partial<FeedOverview>): FeedOverview => ({
  from: '2026-12-01', to: TODAY, days: [], recorded: 0, partial: 0, unrecorded: 0, assessments: {}, own_days: 0,
  purchased_days: 0, mixed_days: 0, purchase_cost_minor: 0, unknown_costs: 0, month_only_left_out: 0,
  expense_cost_minor: 0, crops: [], quantities: [], ...over,
});
const rows = (over: Partial<FeedOverview>) => feedRows(range(over), (id) => ({ khal: 'Khal banola', berseem: 'Berseem' })[id] ?? id);

describe('one row for each feed', () => {
  it('puts a bought feed\'s days, amount, cost and last delivery together', () => {
    const [khal] = rows({ days: [day('2026-12-30', 'enough', [line('khal', 'purchased')]), day('2026-12-31', 'enough', [line('khal', 'purchase')])],
      quantities: [bought({})] });
    expect(khal).toMatchObject({ label: 'Khal banola', source: 'Bought in', daysFed: 2, bought: '280 kg',
      cost: 'Rs 32,600.00', latestNote: '40 kg', cropId: null });
    expect(khal.latest).toMatch(/^Bought 28 Dec/);
  });
  it('counts only the supply days in these dates, and a crop with no cost is never Rs 0.00', () => {
    const [b] = rows({ crops: [crop({ supply_days: ['2026-11-30', '2026-12-01', '2027-01-01'], expense_minor: 0, expense_in_range_minor: 0 })] });
    expect(b).toMatchObject({ cropId: 'berseem-crop', source: 'Own crop, 3 acres', daysFed: 2, cost: 'None entered', costKnown: false, latest: 'Cutting' });
  });
  it('tells a crop\'s cost in these dates from all it has cost', () => {
    const cost = (here: number, ever: number) => {
      const [r] = rows({ crops: [crop({ expense_in_range_minor: here, expense_minor: ever })] });
      return [r.cost, r.costNote];
    };
    expect(cost(50000, 350000)).toEqual(['Rs 500.00', 'Rs 3,500.00 all time']);
    expect(cost(0, 350000)).toEqual(['None in these dates', 'Rs 3,500.00 all time']);
    expect(cost(50000, 50000)).toEqual(['Rs 500.00', '']);
  });
  it('a feed grown and bought is two supplies, each with its own days', () => {
    const found = rows({
      days: [day('2026-12-30', 'enough', [line('berseem', 'crop')]), day('2026-12-31', 'enough', [line('berseem', 'crop', 'purchased')])],
      crops: [crop({ supply_days: ['2026-12-30', '2026-12-31'] })],
    });
    expect(found.map((r) => [r.label, r.source, r.daysFed])).toEqual([['Berseem 2026-27', 'Own crop, 3 acres', 2], ['Berseem', 'Bought in', 1]]);
    expect([found[1].bought, found[1].cost]).toEqual(['None in these dates', '–']);
  });
  it('says who each supply was given to, from its own lines only', () => {
    const to = (l: FeedLine, recipients: string): FeedLine => ({ ...l, recipients });
    const found = rows({
      days: [
        day('2026-12-30', 'enough', [to(line('berseem', 'crop'), 'herd'), to(line('khal', 'purchased'), 'milking')]),
        day('2026-12-31', 'enough', [line('berseem', 'crop'), to(line('khal', 'purchased'), 'milking')]),
      ],
      crops: [crop({ supply_days: ['2026-12-30', '2026-12-31'] })],
      quantities: [bought({}), bought({ item_id: 'chokar' })],
    });
    expect(found.map((r) => [r.label, r.givenTo])).toEqual([
      ['Berseem 2026-27', 'Given to the whole herd on 1 of 2 days, not known on 1'],
      ['Khal banola', 'Given to milking animals on all 2 days'],
      ['chokar', ''],
    ]);
  });
  it('says what was not weighed or priced, and never adds different units', () => {
    const [khal] = rows({ quantities: [bought({ unmeasured: 1, unknown_costs: 1 }), bought({ unit: 'trolley', quantity: 2, cost_minor: 0, unknown_costs: 1, latest: { on: '2026-12-01', on_precision: 'month', quantity: 2 } })] });
    expect(khal).toMatchObject({ bought: '280 kg + 2 trolley', boughtNote: '1 purchase not measured', costNote: '2 purchases without a price' });
    const [unpriced] = rows({ quantities: [bought({ quantity: 0, unmeasured: 1, cost_minor: 0, unknown_costs: 1, latest: { on: '2026-12-01', on_precision: 'month', quantity: null } })] });
    expect(unpriced).toMatchObject({ bought: 'Not measured', boughtNote: '', cost: 'Cost unknown', costNote: '', latest: 'Bought Dec 2026', latestNote: '' });
  });
  it('an unknown source is said as that', () => {
    expect(rows({ days: [day('2026-12-30', 'enough', [line('khal', 'unknown')])] })[0].source).toBe('Source not known');
  });
  it('a finished crop stays only while these dates or its buyers concern it', () => {
    const shown = (over: object) => rows({ crops: [crop({ status: 'finished', ...over })] }).length;
    expect(shown({})).toBe(0);
    expect(shown({ supply_days: ['2026-12-05'] })).toBe(1);
    expect(shown({ expense_in_range_minor: 100 })).toBe(1);
    expect(shown({ sales_summary: { sales: 1, owed_minor: 100 } })).toBe(1);
    expect(rows({ crops: [crop({ status: 'growing' })] }).length).toBe(1);
  });
  it('lists crops first, then the feed given most often', () => {
    const found = rows({ crops: [crop({})], quantities: [bought({ item_id: 'chokar' }), bought({})],
      days: [day('2026-12-30', 'enough', [line('khal', 'purchased')])] });
    expect(found.map((r) => r.key)).toEqual(['berseem-crop', 'khal', 'chokar']);
  });
});

describe('the total and what it leaves out', () => {
  it('adds purchases and crop costs, and never shows an unknown or missing cost as zero', () => {
    expect(feedTotal(range({ purchase_cost_minor: 4110000, expense_cost_minor: 50000 }))).toBe('Rs 41,600.00');
    expect(feedTotal(range({ unknown_costs: 1 }))).toBe('Cost unknown');
    expect(feedTotal(range({}))).toBe('None entered');
  });
  it('names the crops with nothing entered, unpriced purchases and month-only ones', () => {
    expect(totalGaps(range({ crops: [crop({ id: 's', label: 'Sugarcane' }), crop({}), crop({ id: 'm', label: 'Maize', expense_minor: 5 })],
      unknown_costs: 1, month_only_left_out: 2 }))).toEqual([
      'No cost is entered yet for Berseem 2026-27 and Sugarcane.',
      '1 purchase with an unknown total, not included.',
      '2 purchases known only by their month left out: these dates cover part of that month.',
    ]);
    expect(totalGaps(range({}))).toEqual([]);
  });
});

describe('how the days went', () => {
  const said = (days: FeedDay[], over: Partial<FeedOverview> = {}) => feedingSummary(range({ days, ...over }), TODAY);
  it.each([
    ['all well', [day('2026-12-31'), day(TODAY)], 'All 2 days are recorded. Fresh fodder was enough every day.'],
    ['today still to do', [day('2026-12-30'), day('2026-12-31'), day(TODAY, null)], 'All 2 days before today are recorded. Today is not recorded yet. Fresh fodder was enough on every recorded day.'],
    ['a gap', [day('2026-12-30', null), day('2026-12-31', 'short'), day(TODAY)], '2 of 3 days are recorded. Fresh fodder was enough on 1 of them.'],
    ['nothing', [day('2026-12-31', null)], 'No day is recorded in these dates.'],
    ['still to come', [day('2027-01-02', null)], 'These dates have not come yet.'],
    ['one day', [day(TODAY)], 'This day is recorded. Fresh fodder was enough.'],
  ])('%s', (_name, days, words) => expect(said(days)).toBe(words));
  it('a day still to come is not a missing record', () => {
    const days = [day('2026-12-31'), day(TODAY), day('2027-01-02', null)];
    expect(said(days)).toContain('All 2 days are recorded.');
    expect(feedCalendar(range({ days }), TODAY).flatMap((m) => m.days.map((d) => d.on))).toEqual(['2026-12-31', TODAY]);
  });
  it('says when fresh fodder was bought in', () => {
    expect(said([day(TODAY)], { purchased_days: 1 })).toContain('Fresh fodder was bought in on 1 day.');
  });
  it('lists only the days worth opening, newest first', () => {
    expect(dayExceptions(range({ days: [day('2026-12-29', 'short'), day('2026-12-30', 'short', [], 'partial'), day('2026-12-31'), day(TODAY, null)] }))).toEqual([
      { label: 'Not enough fodder', days: ['2026-12-30', '2026-12-29'] },
      { label: 'Partly recorded', days: ['2026-12-30'] },
    ]);
  });
  it('the calendar shows each month, marks the unusual days and keeps to a year', () => {
    const months = feedCalendar(range({ days: [day('2026-12-30', 'short'), day('2026-12-31', 'enough', [], 'partial'), day(TODAY, null)] }), TODAY);
    expect(months.map((m) => [m.label, m.days.map((d) => d.state)])).toEqual([['Dec 2026', ['short', 'partial']], ['Jan 2027', ['missing']]]);
    expect(months[1].days[0].title).toContain('not recorded');
    const long = Array.from({ length: 14 }, (_, i) => day(`202${i < 2 ? 5 : 6}-${String(i < 2 ? 11 + i : i - 1).padStart(2, '0')}-01`));
    const kept = feedCalendar(range({ days: long }), TODAY);
    expect([kept.length, kept[0].key, kept.at(-1)!.key]).toEqual([12, '2026-01', '2026-12']);
  });
});

describe('a range of dates', () => {
  it.each([
    ['2026-12-01', '2027-01-01', '1 Dec 2026 – 1 Jan 2027'],
    ['2026-12-01', '2026-12-31', '1 – 31 Dec 2026'],
    ['2026-11-05', '2026-12-31', '5 Nov – 31 Dec 2026'],
    ['2027-01-01', '2027-01-01', '1 Jan 2027'],
  ])('%s to %s is %s', (from, to, words) => expect(feedRange(from, to)).toBe(words));
});
