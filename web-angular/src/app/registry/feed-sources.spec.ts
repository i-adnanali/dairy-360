import { sourceChoices } from './feed-sources';
import { blankFeed, type FeedLine, type FeedRecord } from './feed-model';

const record = (id: string, over: Partial<FeedRecord>): FeedRecord => ({ ...blankFeed(), id, ...over });
const items = [
  record('berseem', { label: 'Berseem', category: 'fresh_fodder' }),
  record('cane', { label: 'Sugarcane', category: 'fresh_fodder' }),
  record('maize', { label: 'Green maize', category: 'fresh_fodder' }),
  record('khal', { label: 'Khal', category: 'concentrate' }),
];
const crop = (id: string, label: string) => record(id, { label, status: 'cutting' });
const bought = (id: string, on: string, item_id = 'khal') => record(id, { item_id, on });
const line = (item_id: string, sources: FeedLine['sources'] = []) => ({ item_id, sources });
const ids = (rows: FeedRecord[]) => rows.map((r) => r.id);
const pick = (l: ReturnType<typeof line>, over: Partial<Parameters<typeof sourceChoices>[1]> = {}) =>
  sourceChoices(l, { on: '2026-12-31', items, crops: [], purchases: [], savedPurchase: '', ...over });

describe('the crops a feed line offers', () => {
  const crops = [crop('b', 'Berseem 2026-27'), crop('s', 'sugarcane, canal side')];
  it('offers the crop named after the feed, and sets the other feed\'s crop aside', () => {
    const berseem = pick(line('berseem'), { crops });
    expect([ids(berseem.crops), ids(berseem.moreCrops)]).toEqual([['b'], ['s']]);
    const cane = pick(line('cane'), { crops });
    expect([ids(cane.crops), ids(cane.moreCrops)]).toEqual([['s'], ['b']]);
  });
  it('offers a crop whose name says no feed, or says both, on every fresh-fodder line', () => {
    const open = [crop('x', 'North plot'), crop('y', 'Berseem and sugarcane mix')];
    for (const id of ['berseem', 'cane']) expect(ids(pick(line(id), { crops: open }).crops)).toEqual(['x', 'y']);
  });
  it('matches whole words only', () => {
    // "Sugarcaneland" is not the word "Sugarcane", so nothing says whose crop it is.
    expect(ids(pick(line('berseem'), { crops: [crop('x', 'Sugarcaneland')] }).crops)).toEqual(['x']);
    expect(ids(pick(line('berseem'), { crops: [crop('x', 'GREEN  MAIZE-2027')] }).moreCrops)).toEqual(['x']);
  });
  it('reads names that are not in Latin letters', () => {
    const urdu = [record('b', { label: 'برسیم', category: 'fresh_fodder' }), record('c', { label: 'گنا', category: 'fresh_fodder' })];
    const c = pick(line('b'), { items: urdu, crops: [crop('1', 'برسیم 2026'), crop('2', 'گنا 2026')] });
    expect([ids(c.crops), ids(c.moreCrops)]).toEqual([['1'], ['2']]);
  });
  it('keeps a crop already chosen on the line, whatever its name', () => {
    const c = pick(line('berseem', [{ kind: 'crop', ref_id: 's' }]), { crops });
    expect([ids(c.crops), c.moreCrops]).toEqual([['b', 's'], []]);
  });
  it('offers no crop for a feed that is not fresh fodder, or before a feed is chosen', () => {
    for (const id of ['khal', '']) {
      const c = pick(line(id), { crops });
      expect([c.crops, c.moreCrops]).toEqual([[], []]);
    }
  });
});

describe('the deliveries a feed line offers', () => {
  const purchases = [bought('d06', '2026-12-06'), bought('d24', '2026-12-24'), bought('d28', '2026-12-28'),
    bought('d16', '2026-12-16'), bought('other', '2026-12-30', 'berseem')];
  it('offers the newest two of this feed, newest first, and sets earlier ones aside', () => {
    const c = pick(line('khal'), { purchases });
    expect([ids(c.purchases), ids(c.morePurchases)]).toEqual([['d28', 'd24'], ['d16', 'd06']]);
  });
  it('counts from the day being recorded, and never offers a later delivery', () => {
    const c = pick(line('khal'), { purchases, on: '2026-12-20' });
    expect([ids(c.purchases), ids(c.morePurchases)]).toEqual([['d16', 'd06'], []]);
  });
  it('keeps an earlier delivery already chosen, and a later one saved on the line', () => {
    const sources = [{ kind: 'purchase', ref_id: 'd06' }];
    expect(ids(pick(line('khal', sources), { purchases }).purchases)).toEqual(['d28', 'd24', 'd06']);
    expect(ids(pick(line('khal', [{ kind: 'purchase', ref_id: 'd28' }]), { purchases, on: '2026-12-20' }).purchases)).toEqual(['d28', 'd16', 'd06']);
  });
  it('keeps the purchase just recorded from this page, however early it is dated', () => {
    expect(ids(pick(line('khal'), { purchases, savedPurchase: 'd06' }).purchases)).toEqual(['d28', 'd24', 'd06']);
  });
});
