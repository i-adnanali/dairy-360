import { dayStanding, feedDay, feedLabel, feedProvenance, feedRelativeDay, feedWeekday, deliveredWithin, feedDelivery } from './feed-format';
import { SECTIONS, activeViewPath } from './navigation';

describe('feed formatting', () => {
  it('shows calendar dates as the rest of the app does', () => {
    expect(feedDay('2026-11-06', '2026-11-08')).toBe('6 Nov');
    expect(feedDay('2025-01-31', '2026-11-08')).toBe('31 Jan 2025');
    expect(feedDay('not a date', '2026-11-08')).toBe('not a date');
    expect(feedDay(null)).toBe('');
  });
  it('names today and yesterday, and the weekday', () => {
    expect(feedRelativeDay('2026-11-08', '2026-11-08')).toBe('Today');
    expect(feedRelativeDay('2026-11-07', '2026-11-08')).toBe('Yesterday');
    expect(feedRelativeDay('2026-11-01', '2026-11-08')).toBe('1 Nov');
    expect(feedRelativeDay('2026-02-28', '2026-03-01')).toBe('Yesterday');
    expect(feedWeekday('2026-11-08')).toBe('Sun');
  });
  it('sentence-cases stored values and never prints the wire', () => {
    expect(feedLabel('water_mixed')).toBe('Water mixed');
    expect(feedProvenance({ recorded_by: 'adnan', source_form: 'direct_entry', recorded_at: '2026-11-06T13:28:31.389Z', revision: 1, source_ref: null }))
      .toBe('Recorded by adnan · Direct entry · 6 Nov, 18:28 · Revision 1 · No source reference');
  });
  it('a missing day is "Not recorded", never a zero', () => {
    expect(dayStanding(null)).toEqual({ label: 'Not recorded', tone: 'ended' });
    expect(dayStanding({ completeness: 'partial' }).label).toBe('Partial');
    expect(dayStanding({ completeness: 'complete' }).label).toBe('Recorded');
  });
});

describe('section view matching', () => {
  const feed = SECTIONS.find((s) => s.label === 'Feed')!;
  const herd = SECTIONS.find((s) => s.label === 'Herd')!;
  it('keeps your place on a record under a list', () => {
    expect(activeViewPath(feed, '/feed')).toBe('/feed');
    expect(activeViewPath(feed, '/feed/crops/abc')).toBe('/feed/crops');
    expect(activeViewPath(feed, '/feed/purchases/new')).toBe('/feed/purchases');
    expect(activeViewPath(feed, '/feed/daily/2026-11-08')).toBe('/feed/daily');
    expect(activeViewPath(feed, '/feed/items?x=1')).toBe('/feed/items');
  });
  it('the root view claims only itself, or a page with no view of its own', () => {
    expect(activeViewPath(herd, '/animals/calvings/new')).toBe('/animals/calvings');
    expect(activeViewPath(herd, '/animals/BD-0001')).toBe('/animals');
    expect(activeViewPath(herd, '/animals')).toBe('/animals');
  });
});

describe('the Breeding view', () => {
  it('is always in Herd, after Health', () => {
    const herd = SECTIONS.find((s) => s.label === 'Herd')!;
    expect(herd.views.map((v) => v.label)).toEqual(['Animals', 'Calvings', 'Health', 'Breeding']);
    expect(herd.views.find((v) => v.label === 'Breeding')!.path).toBe('/animals/breeding');
    expect(activeViewPath(herd, '/animals/breeding?animal=BD-0007')).toBe('/animals/breeding');
  });
});

describe('a delivery date', () => {
  it('shows a month as a month, never as its first day', () => {
    expect(feedDelivery({ on: '2026-11-01', on_precision: 'month' })).toBe('Nov 2026');
    expect(feedDelivery({ on: '2025-11-01', on_precision: null })).toBe('1 Nov 2025');
    expect(feedDelivery({ on: '2025-11-01' })).toBe('1 Nov 2025');
  });
  it('is inside a range wherever its month touches it', () => {
    const nov = { on: '2026-11-01', on_precision: 'month' };
    expect([['2026-11-10', '2026-11-20'], ['2026-11-30', ''], ['', '2026-11-01'], ['2026-12-01', ''], ['', '2026-10-31']]
      .map(([from, to]) => deliveredWithin(nov, from, to))).toEqual([true, true, true, false, false]);
    expect(deliveredWithin({ on: '2026-11-01' }, '2026-11-10', '2026-11-20')).toBe(false);
  });
});
