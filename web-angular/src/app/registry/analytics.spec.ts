import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideCharts, withDefaultRegisterables } from 'ng2-charts';
import type { AnalyticsReport } from '@dairy/shared';
import { AnalyticsPage, defaultAnalyticsDay } from "./analytics-page/analytics-page";
import { RegistryApi } from './api';
import { MonthDownload } from './month-download/month-download';

function report(): AnalyticsReport {
  const coverage = {
    expected: 4,
    measured: 3,
    unmeasured: 0,
    notMilked: 0,
    missing: 1,
    pending: 0,
    unexpected: 0,
    uncertain: 0,
    recordingPct: 75,
    measurementPct: 75,
  };
  const metrics = {
    coverage,
    produced: 30,
    sold: 20,
    nonSale: 0,
    dispatched: 20,
    difference: 10,
    differencePct: null,
    unavailableReasons: ['incomplete_production'],
    dispatchExpected: 2,
    dispatchRecorded: 2,
    dispatchMissing: 0,
    dispatchPending: 0,
    dispatchRows: 2,
    nonSaleByKind: {},
    salesMinor: 350000,
    unpricedLitres: 0,
    milkedAnimals: 2,
    meanDailyYield: 20,
    eligibleAnimalDays: 1,
    excludedAnimalDays: 1,
  };
  const spent = { feedMinor: 560000, wagesMinor: null, cropsMinor: null, totalMinor: 560000, unpriced: 0, wagesMissing: 0 };
  const out = {
    dispatched: 20,
    sold: 20,
    nonSale: 0,
    salesMinor: 350000,
    unpricedLitres: 0,
    averagePriceMinor: 17500,
    soldPct: 100,
    days: 1,
    litresPerDay: 20,
    salesPerDayMinor: 350000,
    missing: 0,
  };
  return {
    metricVersion: 5,
    costs: {
      totals: spent,
      rows: [
        { kind: 'feed', id: 'k', label: 'Khal', amountMinor: 450000, count: 2, unpriced: 0, quantity: 40, unit: 'kg', unitCostMinor: 11250, month: null },
        { kind: 'feed', id: 'c', label: 'Chokar', amountMinor: 110000, count: 1, unpriced: 0, quantity: null, unit: null, unitCostMinor: null, month: null },
      ],
      wagesLeftOut: 0,
      monthOnlyLeftOut: 0,
    },
    milkOut: {
      period: out,
      detail: null,
      takers: [
        { id: 'b', name: 'Buyer', kind: 'dodhi', billable: true, litres: 20, sharePct: 100, salesMinor: 350000, salesPct: 100, averagePriceMinor: 17500, litresPerDay: 20, previousLitresPerDay: 10 },
        { id: 'h', name: 'House', kind: 'home', billable: false, litres: 0, sharePct: 0, salesMinor: null, salesPct: null, averagePriceMinor: null, litresPerDay: 0, previousLitresPerDay: 0 },
      ],
      notes: [{ on: '2026-09-14', names: ['Buyer', 'House', 'Staff'], litres: null, text: 'Free milk day' }],
      months: [
        { ...out, month: '2026-08', inProgress: false, litresPerDay: 10, costs: { ...spent, feedMinor: null, wagesMinor: 2500000, totalMinor: 2500000 } },
        { ...out, month: '2026-09', inProgress: true, costs: { ...spent, wagesMissing: 2 } },
      ],
      comparison: {
        from: '2026-09-14', to: '2026-09-14', previousFrom: '2026-09-13', previousTo: '2026-09-13',
        litresPct: 100, salesPct: 100, pricePct: 0, soldPoints: -1, reason: null,
      },
    },
    money: {
      months: [
        { month: '2026-08', inProgress: false, owedStartMinor: null, advanceStartMinor: 0, soldMinor: 1000000, receivedMinor: null, adjustedMinor: 0, owedEndMinor: 1000000, advanceEndMinor: 0, unpriced: 0, missing: 0 },
        { month: '2026-09', inProgress: true, owedStartMinor: 1000000, advanceStartMinor: 0, soldMinor: 350000, receivedMinor: 900000, adjustedMinor: 0, owedEndMinor: 450000, advanceEndMinor: 0, unpriced: 0, missing: 0 },
      ],
      unpriced: 0,
    },
    generatedAt: '2026-09-15T00:00:00Z',
    timezone: 'Asia/Karachi',
    scope: {
      view: 'day',
      on: '2026-09-14',
      from: '2026-09-14',
      to: '2026-09-14',
      session: 'all',
      inProgress: false,
      notStarted: false,
    },
    metrics,
    buckets: [
      { ...metrics, key: '2026-09-14/morning', on: '2026-09-14', session: 'morning' },
      {
        ...metrics,
        key: '2026-09-14/evening',
        on: '2026-09-14',
        session: 'evening',
        produced: null,
      },
    ],
    production: {
      items: [],
      page: 1,
      pageSize: 25,
      totalItems: 63,
      totalPages: 3,
      sort: 'identifier',
      direction: 'asc',
    },
    reconciliation: {
      items: [],
      page: 1,
      pageSize: 25,
      totalItems: 2,
      totalPages: 1,
      sort: 'date',
      direction: 'desc',
    },
    comparison: {
      from: null,
      to: null,
      previousFrom: null,
      previousTo: null,
      current: null,
      previous: null,
      currentDays: 0,
      previousDays: 0,
      currentDailyAverage: null,
      previousDailyAverage: null,
      percent: null,
      reason: 'Incomplete comparison',
    },
  };
}
async function mount(analytics: (q: Record<string, string>) => Promise<AnalyticsReport>) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideCharts(withDefaultRegisterables()),
      { provide: RegistryApi, useValue: { analytics } },
    ],
  });
  const f = TestBed.createComponent(AnalyticsPage);
  f.detectChanges();
  await new Promise((r) => setTimeout(r, 0));
  f.detectChanges();
  return f;
}
// The fixtures are dated September 2026, and the app adds the year to any date outside
// the current farm year. So "today" is fixed here: 24 December 2026, 12:00 on the farm.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T07:00:00Z') }));
afterEach(() => vi.useRealTimers());
afterEach(() => TestBed.resetTestingModule());
describe('Owner analytics', () => {
  it('renders partial totals and preserves chart gaps instead of inventing zero', async () => {
    const f = await mount(async () => report());
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('30 L');
    expect(el.textContent).toContain('1 missing');
    expect(el.textContent).toContain('incomplete production');
    const measured = f.componentInstance.chartData().datasets.find((d) => d.label === 'Measured (L)');
    expect(measured?.data[1]).toBeNull();
    expect(el.querySelector('app-pagination')?.textContent).toContain('1–25 of 63');
  });
  it('moves the page-wide selection without losing the period and search context', async () => {
    const f = await mount(async () => report());
    const router = TestBed.inject(Router);
    await router.navigate([], { queryParams: { view: 'month', on: '2026-09-14', search: 'Noor', detailOn: '2026-09-14', detailSession: 'morning' } });
    await f.whenStable();
    (f.componentInstance as any).moveBucket(1);
    await f.whenStable();
    expect(router.url).toContain('detailSession=evening');
    expect(router.url).toContain('view=month');
    expect(router.url).toContain('search=Noor');
    f.detectChanges();
    // The pick applies to the whole page: the bar names it and the figures follow it.
    expect(f.nativeElement.querySelector('[data-role="selection-bar"]')?.textContent).toContain('Evening');
    expect(f.componentInstance.shown()?.produced).toBeNull();
    expect(f.nativeElement.querySelector('[aria-pressed="true"][aria-label^="Mon 14 Sep · Evening"]')).not.toBeNull();
    (f.componentInstance as any).moveBucket(1);
    await f.whenStable();
    expect(router.url).toContain('detailSession=evening');
  });
  it('Download month passes a finished month being viewed, otherwise lets the server choose', async () => {
    const f = await mount(async () => report());
    const opened = vi.spyOn(MonthDownload, 'open').mockReturnValue(undefined as never);
    const press = async (queryParams: Record<string, string>) => {
      await TestBed.inject(Router).navigate([], { queryParams });
      await new Promise((r) => setTimeout(r, 0));
      f.detectChanges();
      ([...f.nativeElement.querySelectorAll('button')] as HTMLButtonElement[]).find((b) => b.textContent?.trim() === 'Download month')!.click();
      return opened.mock.calls.at(-1)?.[1];
    };
    expect(await press({ view: 'month', on: '2026-08-10' })).toBe('2026-08');
    expect(await press({ view: 'month', on: '2026-09-10' })).toBeNull(); // in progress
    expect(await press({ view: 'month', on: '2025-01-10' })).toBeNull(); // no records
    expect(await press({ view: 'week', on: '2026-08-10' })).toBeNull();
    opened.mockRestore();
  });
  it('pages through the API and resets page when a filter changes', async () => {
    const api = vi.fn(async (q: Record<string, string>) => {
      const r = report();
      r.production.page = Number(q['page']);
      return r;
    });
    const f = await mount(api);
    await TestBed.inject(Router).navigate([], { queryParams: { page: '2' } });
    await new Promise((r) => setTimeout(r, 0));
    f.detectChanges();
    expect(api.mock.calls.at(-1)?.[0]['page']).toBe('2');
    expect(f.componentInstance.report()?.metrics.produced).toBe(30);
    f.componentInstance.change({ session: 'morning' }, false);
    await new Promise((r) => setTimeout(r, 0));
    f.detectChanges();
    expect(api.mock.calls.at(-1)?.[0]['page']).toBe('1');
    expect(api.mock.calls.at(-1)?.[0]['session']).toBe('morning');
  });
  it('does not label old results with new filters if a request fails', async () => {
    const f = await mount(async (q) => {
      if (q['view'] === 'month') throw new Error('offline');
      return report();
    });
    await TestBed.inject(Router).navigate([], { queryParams: { view: 'month' } });
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(f.componentInstance.report()).toBeNull();
    expect(f.nativeElement.textContent).toContain('offline');
  });
  it('retains a failed refresh as explicitly stale, while zero remains a value', async () => {
    let fail = false;
    const f = await mount(async () => {
      if (fail) throw new Error('offline');
      const r = report();
      r.metrics.produced = 0;
      return r;
    });
    expect(f.componentInstance.litres(0)).toBe('0 L');
    expect(f.componentInstance.litres(null)).toBe('Not available');
    fail = true;
    f.componentInstance.refresh();
    f.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    f.detectChanges();
    expect(f.componentInstance.report()?.metrics.produced).toBe(0);
    expect(f.nativeElement.textContent).toContain('Previous results');
  });
});

describe('B4 analytics semantics and filter matrix', () => {
  for (const view of ['day', 'week', 'month'])
    for (const session of ['all', 'morning', 'evening']) {
      it(`${view}/${session} retains query filters and unchanged supplied numbers`, async () => {
        const api = vi.fn(async () => report());
        const f = await mount(api);
        await TestBed.inject(Router).navigate([], {
          queryParams: { view, session, on: '2026-09-14' },
        });
        await f.whenStable();
        f.detectChanges();
        const q = api.mock.calls.at(-1);
        expect(q).toBeDefined();
        expect(f.componentInstance.q().view).toBe(view);
        expect(f.componentInstance.q().session).toBe(session);
        expect(f.componentInstance.report()!.metrics).toEqual(report().metrics);
        const headings = Array.from(
          f.nativeElement.querySelectorAll('section[aria-label="Period totals"] dt'),
        ).map((h: any) => h.textContent.trim());
        expect(headings).toEqual([
          'Milk out',
          'Sales',
          'Average price',
          'Share sold',
          'Costs',
        ]);
        f.componentInstance.showData.set(true);
        f.detectChanges();
        expect(f.nativeElement.querySelector('#analytics-chart-data table')).not.toBeNull();
      });
    }
  it('distinguishes measured zero, no records, unmeasured records, unexpected records and unavailable differences', async () => {
    const f = await mount(async () => report());
    const c = {
      ...report().metrics.coverage,
      measured: 0,
      unmeasured: 0,
      notMilked: 0,
      unexpected: 0,
    };
    const a = f.componentInstance;
    expect(a.production(0, c)).toBe('0 L');
    expect(a.production(null, c)).toBe('No records');
    expect(a.production(null, { ...c, unmeasured: 1 })).toBe('No measurements');
    expect(a.production(null, { ...c, unexpected: 1 })).toBe('No measurements');
    expect(a.litres(-1.235)).toBe('\u22121.24 L');
    expect(a.litres(null)).toBe('Not available');
    expect(a.differenceNote(report().metrics)).toContain('Partial coverage');
    expect(a.differenceNote({ ...report().metrics, difference: null })).toContain(
      'Difference unavailable',
    );
    expect(a.differenceNote({...report().metrics, coverage: {...c, measured:4, expected:4, missing:0, pending:0, uncertain:0}, dispatchMissing:0, dispatchPending:0, unavailableReasons:[]})).toContain('Recorded coverage only');
    expect(a.dispatch({...report().metrics,dispatched:null,dispatchRows:0})).toBe('No records');
    expect(a.dispatch({...report().metrics,dispatched:null,dispatchRows:1})).toBe('Not available');
    expect(a.bucketLabel(report().buckets[0])).toContain('Mon 14 Sep · Morning');
    expect(a.bucketLabel(report().buckets[0])).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
  it('retry retains selected filters and distinguishes an in-flight refresh from fresh data', async () => {
    let fail = true;
    const api = vi.fn(async () => {
      if (fail) throw Error('offline');
      return report();
    });
    const f = await mount(api);
    await TestBed.inject(Router).navigate([], {
      queryParams: { view: 'week', session: 'evening', on: '2026-09-14' },
    });
    await f.whenStable();
    f.detectChanges();
    fail = false;
    const retry = Array.from(f.nativeElement.querySelectorAll('button')).find(
      (b: any) => b.textContent.trim() === 'Retry',
    ) as HTMLButtonElement;
    retry.click();
    await f.whenStable();
    f.detectChanges();
    expect(f.componentInstance.q().session).toBe('evening');
    expect(f.componentInstance.q().view).toBe('week');
    expect(f.componentInstance.error()).toBe('');
  });
});

it('exposes No measurements rather than the generic no-record label to assistive technology', async () => {
  const r = report();
  r.production.items = [
    {
      id: 'A',
      identifier: 'A',
      name: null,
      tag: null,
      litres: null,
      coverage: { ...r.metrics.coverage, measured: 0, unmeasured: 1 },
      eligibleAnimalDays: 0,
    },
  ];
  const f = await mount(async () => r);
  expect(
    f.nativeElement.querySelector('td span[aria-label="No measurements"]')?.textContent,
  ).toContain('No measurements');
});

describe('analytics arrangement', () => {
  it('opens on a week, names the period in words and drops zero-count noise', async () => {
    const f = await mount(async () => report());
    const a = f.componentInstance as any;
    expect(a.q().view).toBe('week');
    expect(a.coverageText({ ...report().metrics.coverage, missing: 0 })).toBe('Nothing missing');
    expect(a.coverageText(report().metrics.coverage)).toBe('1 missing');
    expect(a.differenceNote({ ...report().metrics, difference: null })).not.toContain('..');
    expect(a.bucketName({ on: '2026-09-14', session: 'morning' })).toBe('Mon 14 Sep · Morning');
  });
  it('lists what is still to record with a link to each sheet', async () => {
    const f = await mount(async () => report());
    const links = Array.from(f.nativeElement.querySelectorAll('[data-role="to-review"] a') as NodeListOf<HTMLAnchorElement>)
      .map((a) => a.getAttribute('href'));
    expect(links.some((h) => h?.startsWith('/milk/milking') && h.includes('on=2026-09-14'))).toBe(true);
  });
  it('selecting the same bucket again returns to the whole period', async () => {
    const f = await mount(async () => report());
    const a = f.componentInstance as any;
    const b = report().buckets[0];
    a.selectBucket(b); await f.whenStable();
    expect(a.q().detailOn).toBe('2026-09-14');
    expect(a.shown().produced).toBe(30);
    a.selectBucket(b); await f.whenStable();
    expect(a.q().detailOn).toBe('');
  });
});

describe('analytics restructure', () => {
  it('shows sold and not sold as missing, never 0 L, when no dispatch was recorded', async () => {
    const r = report();
    r.metrics = { ...r.metrics, sold: null, nonSale: null, salesMinor: null, dispatched: null, dispatchRows: 0, difference: null };
    r.milkOut.period = { ...r.milkOut.period, dispatched: null, sold: null, nonSale: null, salesMinor: null, averagePriceMinor: null, soldPct: null, days: 0, litresPerDay: null, salesPerDayMinor: null };
    r.buckets = r.buckets.map((b) => ({ ...b, sold: null, nonSale: null, salesMinor: null, dispatched: null, dispatchRows: 0, difference: null }));
    const f = await mount(async () => r);
    f.componentInstance.showData.set(true);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('section[aria-label="Period totals"]')?.textContent).toContain('No dispatch recorded');
    const cells = Array.from(el.querySelectorAll('#analytics-chart-data tbody td')).map((td) => td.textContent!.trim());
    expect(cells).not.toContain('0 L');
    expect(el.querySelectorAll('#analytics-chart-data span[aria-label="No dispatch recorded"]').length).toBe(8);
  });
  it('marks a total built from incomplete milkings as partial, not known', async () => {
    const f = await mount(async () => report());
    const a = f.componentInstance as any;
    const m = report().metrics;
    expect(a.producedAmount(30, m.coverage)).toEqual(jasmineLike({ state: 'approximate', qualifier: 'partial' }));
    expect(a.producedAmount(30, { ...m.coverage, missing: 0 })).toEqual(jasmineLike({ state: 'known', qualifier: '' }));
    expect(a.producedAmount(null, { ...m.coverage, measured: 0 }).state).toBe('no-record');
  });
  it('keeps the last results on screen while the next query loads', async () => {
    let release!: () => void;
    let hold = false;
    const f = await mount(async () => {
      if (hold) await new Promise<void>((r) => (release = r));
      return report();
    });
    hold = true;
    f.componentInstance.change({ sort: 'litres', direction: 'desc' }, false);
    await new Promise((r) => setTimeout(r, 0));
    f.detectChanges();
    expect(f.componentInstance.loading()).toBe(true);
    expect(f.componentInstance.report()).not.toBeNull();
    expect(f.nativeElement.querySelector('.analytics-body')?.getAttribute('aria-busy')).toBe('true');
    release();
  });
  it('narrows Still to record to a picked day', async () => {
    const r = report();
    r.buckets[1] = { ...r.buckets[1], on: '2026-09-13', key: '2026-09-13/evening' };
    const f = await mount(async () => r);
    const a = f.componentInstance as any;
    expect(a.toReview().length).toBe(2);
    await TestBed.inject(Router).navigate([], { queryParams: { detailOn: '2026-09-13', detailSession: 'evening' } });
    await f.whenStable();
    expect(a.toReview().map((x: any) => x.b.on)).toEqual(['2026-09-13']);
  });
  it('opens on the week just ended on a Monday, and on this week otherwise', () => {
    expect(defaultAnalyticsDay('2026-11-09')).toBe('2026-11-08');
    expect(defaultAnalyticsDay('2026-11-10')).toBe('2026-11-10');
  });
  it('writes no empty params and steps the period with [ and ]', async () => {
    const f = await mount(async () => report());
    const router = TestBed.inject(Router);
    await router.navigate([], { queryParams: { view: 'week', on: '2026-09-14' } });
    await f.whenStable();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '[' }));
    await f.whenStable();
    expect(f.componentInstance.q().on).toBe('2026-09-07');
    expect(router.url).not.toMatch(/=(&|$)/);
  });
});

describe('milk out and sales', () => {
  /** This farm today: milk is dispatched, no animal is entered, no milking is measured. */
  function noAnimals(): AnalyticsReport {
    const r = report();
    const coverage = { ...r.metrics.coverage, expected: 0, measured: 0, missing: 0, recordingPct: null, measurementPct: null };
    const bare = { coverage, produced: null, difference: null };
    r.metrics = { ...r.metrics, ...bare };
    r.buckets = r.buckets.map((b) => ({ ...b, ...bare }));
    return r;
  }
  const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

  it('shows sales, price, share and their change without any animal', async () => {
    const f = await mount(async () => noAnimals());
    const totals = text(f.nativeElement.querySelector('section[aria-label="Period totals"]'));
    expect(totals).toContain('Rs 3,500.00');
    expect(totals).toContain('Rs 175.00');
    expect(totals).toContain('up 100%');
    expect(totals).toContain('about the same');
    expect(totals).toContain('down 1 point');
    expect(totals).toContain('14 Sep with 13 Sep');
  });
  it('hides the production figures and says nothing about milkings that never happened', async () => {
    const f = await mount(async () => noAnimals());
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-role="production"]')).toBeNull();
    expect(el.querySelector('[data-role="by-animal"]')).toBeNull();
    expect(text(el.querySelector('[data-role="no-production"]'))).toContain('No milkings are recorded');
    expect(text(el.querySelector('[data-role="to-review"]'))).toContain('every regular buyer');
    expect(el.textContent).not.toContain('expected milking');
    expect(el.textContent).not.toContain('Nothing missing');
    expect(f.componentInstance.chartData().datasets.map((d) => d.label)).toEqual(['Sold (L)', 'Not sold (L)']);
  });
  it('keeps production, coverage and the animal table once milkings exist', async () => {
    const el = (await mount(async () => report())).nativeElement as HTMLElement;
    expect(text(el.querySelector('[data-role="production"]'))).toContain('3 of 4 milkings measured');
    expect(el.querySelector('[data-role="by-animal"]')).not.toBeNull();
    expect(el.querySelector('[data-role="no-production"]')).toBeNull();
  });
  it('gives the reason, not a percentage, when periods cannot be compared', async () => {
    const r = noAnimals();
    r.milkOut.comparison = { ...r.milkOut.comparison, litresPct: null, salesPct: null, pricePct: null, soldPoints: null, reason: 'no milk was recorded in the period before' };
    const el = (await mount(async () => r)).nativeElement as HTMLElement;
    expect(text(el.querySelector('[data-role="comparison"]'))).toContain('no milk was recorded in the period before');
    expect(text(el.querySelector('section[aria-label="Period totals"]'))).not.toMatch(/ up | down /);
    expect(text(el.querySelector('[data-role="takers"]'))).not.toContain('before');
  });
  it('says a price is missing instead of showing smaller sales', async () => {
    const r = noAnimals();
    r.milkOut.period = { ...r.milkOut.period, salesMinor: null, averagePriceMinor: null, unpricedLitres: 5 };
    const totals = text((await mount(async () => r)).nativeElement.querySelector('section[aria-label="Period totals"]'));
    expect(totals).toContain('Price missing');
    expect(totals).toContain('5 L sold without a price');
  });
  it('lists buyers, months and the reason for an unusual day', async () => {
    const el = (await mount(async () => noAnimals())).nativeElement as HTMLElement;
    const rows = Array.from(el.querySelectorAll('[data-role="takers"] tbody tr')).map(text);
    expect(rows[0]).toContain('10 → 20 L');
    expect(rows[1]).toContain('Not sold');
    expect(rows[1]).not.toContain('Rs');
    const months = Array.from(el.querySelectorAll('[data-role="months"] tbody a'));
    expect(months.map(text)).toEqual(['August 2026', 'September 2026']);
    expect(months[0].getAttribute('href')).toBe('/analytics?view=month&on=2026-08-01');
    expect(text(el.querySelector('[data-role="day-notes"]'))).toMatch(/3 took none\s*Free milk day/);
  });
  it("a picked day shows that day's sales and drops the comparison", async () => {
    const r = noAnimals();
    r.milkOut.detail = { ...r.milkOut.period, salesMinor: 70000 };
    const f = await mount(async () => r);
    await TestBed.inject(Router).navigate([], { queryParams: { detailOn: '2026-09-14', detailSession: 'morning' } });
    await f.whenStable();
    f.detectChanges();
    const totals = text(f.nativeElement.querySelector('section[aria-label="Period totals"]'));
    expect(totals).toContain('Rs 700.00');
    expect(totals).not.toContain('up 100%');
  });
});

describe('analytics page: costs', () => {
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  it('lists each feed by name with its quantity, unit cost and share', async () => {
    const el = (await mount(async () => report())).nativeElement as HTMLElement;
    expect(text(el.querySelector('[data-role="cost-total"]'))).toMatch(/Rs 5,600\.00.*feed only/);
    const rows = Array.from(el.querySelectorAll('[data-role="costs"] tbody tr')).map(text);
    expect(rows[0]).toMatch(/Khal · Feed ?2 purchases ?40 kg ?Rs 112\.50 \/ kg ?Rs 4,500\.00 ?80%/);
    expect(rows[1]).toMatch(/Chokar · Feed ?1 purchase ?– ?– ?Rs 1,100\.00 ?20%/);
  });
  it('names wages that are not entered, in the figure and the section', async () => {
    const r = report();
    r.costs.totals = { ...r.costs.totals, wagesMissing: 2 };
    const el = (await mount(async () => r)).nativeElement as HTMLElement;
    expect(text(el.querySelector('[data-role="cost-total"]'))).toMatch(/feed only · wages not entered/);
    expect(text(el.querySelector('[data-role="cost-gaps"]'))).toContain('Wages are not entered for 2 people');
    const months = Array.from(el.querySelectorAll('[data-role="months"] tbody tr'));
    expect(text(months[0])).toContain('Rs 25,000.00');
    expect(text(months[1])).toContain('Not entered');
  });
  it('shows no costs as nothing recorded, never Rs 0', async () => {
    const r = report();
    r.costs = { rows: [], wagesLeftOut: 1, monthOnlyLeftOut: 0, totals: { ...r.costs.totals, feedMinor: null, totalMinor: null } };
    const el = (await mount(async () => r)).nativeElement as HTMLElement;
    expect(text(el.querySelector('[data-role="costs"]'))).toContain('No cost is recorded for');
    expect(text(el.querySelector('[data-role="costs"]'))).toContain('month view only');
    expect(text(el.querySelector('[data-role="cost-total"]'))).not.toContain('Rs');
  });
  it('drops the month cost columns beside one session of milk', async () => {
    const f = await mount(async () => report());
    const heads = () => text(f.nativeElement.querySelector('[data-role="months"] thead'));
    expect(heads()).toContain('Feed bought');
    await TestBed.inject(Router).navigate([], { queryParams: { session: 'morning' } });
    await f.whenStable();
    f.detectChanges();
    expect(heads()).not.toContain('Feed bought');
  });
});

describe('analytics page: money owed by month', () => {
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const money = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-role="money"]')!;
  const cells = (el: HTMLElement, i: number) => [...money(el).querySelectorAll('tbody tr')[i].children].map(text);
  const show = async (r = report()) => (await mount(async () => r)).nativeElement as HTMLElement;

  it('lists what was owed, sold and received in each month', async () => {
    const el = await show();
    expect(money(el)).not.toBeNull();
    expect([...money(el).querySelectorAll('thead th')].map(text)).toEqual(['Month', 'Owed at start', 'Sold', 'Received', 'Owed at end']);
    // Nothing recorded is said, never Rs 0.
    expect(cells(el, 0)[0]).toBe('August 2026');
    expect(cells(el, 0)[1]).not.toContain('Rs');
    expect(cells(el, 0)[3]).not.toContain('Rs');
    expect(cells(el, 1)).toEqual(['September 2026 · so far', 'Rs 10,000.00', 'Rs 3,500.00', 'Rs 9,000.00', 'Rs 4,500.00']);
    expect(money(el).querySelector('tbody a')!.getAttribute('href')).toBe('/analytics?view=month&on=2026-08-01');
    expect(money(el).querySelector('p a')!.getAttribute('href')).toBe('/milk/buyers');
  });
  it('states an advance and an adjustment beside the figure they are not in', async () => {
    const r = report();
    Object.assign(r.money.months[0], { adjustedMinor: 40000 });
    Object.assign(r.money.months[1], { advanceStartMinor: 20000, advanceEndMinor: 50000, adjustedMinor: -30000 });
    const el = await show(r);
    expect(money(el)).not.toBeNull();
    expect(cells(el, 0)[3]).toContain('Rs 400.00 taken off by adjustment');
    expect(cells(el, 1)[1]).toContain('Rs 200.00 paid in advance');
    expect(cells(el, 1)[3]).toContain('Rs 300.00 added by adjustment');
    expect(cells(el, 1)[4]).toContain('Rs 500.00 paid in advance');
  });
  it('marks sales that are not complete, and says when a missing price makes the debt too low', async () => {
    const r = report();
    r.money.months[0].missing = 1;
    Object.assign(r.money.months[1], { unpriced: 1, soldMinor: 0 });
    r.money.unpriced = 1;
    const el = await show(r);
    expect(money(el)).not.toBeNull();
    expect(cells(el, 0)[2]).toContain('partial');
    expect(cells(el, 1)[2]).toBe('Price missing');
    expect(text(money(el))).toContain('1 milk sale has no price and counts as nothing here, so what is owed is too low.');
  });
  it('covers both sessions, and says so beside one session of milk', async () => {
    const f = await mount(async () => report());
    const el = f.nativeElement as HTMLElement;
    expect(money(el)).not.toBeNull();
    expect(text(money(el))).not.toContain('both sessions');
    await TestBed.inject(Router).navigate([], { queryParams: { session: 'morning' } });
    await f.whenStable();
    f.detectChanges();
    expect(text(money(el))).toContain('both sessions');
    expect(cells(el, 1)[2]).toBe('Rs 3,500.00');
  });
  it('is not there before a sale or a payment is recorded', async () => {
    const r = report();
    r.money = { months: [], unpriced: 0 };
    expect(money(await show(r))).toBeNull();
  });
});

describe('analytics page: only true statements', () => {
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const settle = async (f: Awaited<ReturnType<typeof mount>>) => {
    await new Promise((r) => setTimeout(r, 0));
    await f.whenStable();
    f.detectChanges();
  };
  const go = async (f: Awaited<ReturnType<typeof mount>>, queryParams: Record<string, string>) => {
    await TestBed.inject(Router).navigate([], { queryParams });
    await settle(f);
  };
  /** Every milking answered as milked or not milked, and none with litres. */
  function notMeasured(): AnalyticsReport {
    const r = report();
    const coverage = { ...r.metrics.coverage, expected: 12, measured: 0, unmeasured: 10, notMilked: 2, missing: 0, recordingPct: 100, measurementPct: 0 };
    const bare = { coverage, produced: null, difference: null };
    r.metrics = { ...r.metrics, ...bare };
    r.buckets = r.buckets.map((b) => ({ ...b, ...bare }));
    return r;
  }

  it('calls a day complete when every answer is there, measured or not', async () => {
    const a = (await mount(async () => notMeasured())).componentInstance;
    const m = notMeasured().metrics;
    expect(a.standing(m).label).toBe('Complete');
    expect(a.standing({ ...m, coverage: { ...m.coverage, missing: 1 } }).label).toBe('Partial');
    expect(a.standing({ ...m, dispatchMissing: 1 }).label).toBe('Partial');
    // Milkings alone are a record too.
    expect(a.standing({ ...m, dispatched: null }).label).toBe('Complete');
    expect(a.standing({ ...m, dispatched: null, coverage: { ...m.coverage, unmeasured: 0, notMilked: 0, missing: 12 } }).label).toBe('No records');
  });
  it('shows nothing about measured milk until a milking has litres', async () => {
    const f = await mount(async () => notMeasured());
    f.componentInstance.showData.set(true);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-role="production"]')).toBeNull();
    expect(el.querySelector('[data-role="by-animal"]')).toBeNull();
    expect(text(el.querySelector('.legend'))).not.toContain('Measured');
    expect(text(el.querySelector('#analytics-chart-data thead'))).not.toMatch(/Measured|Difference/);
    expect(f.componentInstance.chartData().datasets.length).toBe(2);
    // Recorded is not the same as measured, so it is not called unrecorded.
    const note = text(el.querySelector('[data-role="no-production"]'));
    expect(note).toContain('10 milked, not measured');
    expect(note).toContain('2 not milked');
    expect(note).not.toContain('No milkings are recorded');
    expect(text(el.querySelector('[data-role="to-review"]'))).toContain('every expected milking and every regular buyer');
  });
  it('claims nothing about milkings on a picked day that expected none', async () => {
    const r = notMeasured();
    r.buckets[0] = { ...r.buckets[0], coverage: { ...r.metrics.coverage, expected: 0, unmeasured: 0, notMilked: 0, recordingPct: null, measurementPct: null } };
    const f = await mount(async () => r);
    await go(f, { view: 'day', on: '2026-09-14', detailOn: '2026-09-14', detailSession: 'morning' });
    const el = f.nativeElement as HTMLElement;
    expect(text(el.querySelector('[data-role="to-review"]'))).toContain('Nothing: every regular buyer has an answer');
    expect(text(el.querySelector('[data-role="no-production"]'))).toContain('No milkings are recorded for Mon 14 Sep · Morning');
  });
  it('keeps measured milk when a milking was measured, even at 0 L', async () => {
    const r = report();
    r.metrics = { ...r.metrics, produced: 0 };
    const el = (await mount(async () => r)).nativeElement as HTMLElement;
    expect(el.querySelector('[data-role="production"]')).not.toBeNull();
  });
  it("does not set the whole day's costs beside one session's sales", async () => {
    const f = await mount(async () => report());
    const el = f.nativeElement as HTMLElement;
    expect(text(el.querySelector('[data-role="cost-total"]'))).toContain('Rs 5,600.00');
    await go(f, { session: 'morning' });
    expect(text(el.querySelector('[data-role="cost-total"]'))).not.toContain('Rs');
    expect(text(el.querySelector('[data-role="cost-total"]'))).toContain('Not split');
    // The costs themselves stay listed, and say what they cover.
    expect(text(el.querySelector('[data-role="costs"]'))).toContain('both sessions');
    expect(text(el.querySelector('[data-role="costs"]'))).toContain('Rs 4,500.00');
    // A session picked on the day's chart is one session too.
    await go(f, { view: 'day', on: '2026-09-14', detailOn: '2026-09-14', detailSession: 'morning' });
    expect(text(el.querySelector('[data-role="cost-total"]'))).not.toContain('Rs');
    await go(f, { view: 'day', on: '2026-09-14' });
    expect(text(el.querySelector('[data-role="costs"]'))).not.toContain('both sessions');
  });
  it('opens the payroll of the month the wages are for', async () => {
    const r = report();
    r.costs.rows.push({ kind: 'wages', id: 'wages', label: 'Wages', amountMinor: 3000000, count: 2, unpriced: 0, quantity: null, unit: null, unitCostMinor: null, month: '2026-02' });
    const el = (await mount(async () => r)).nativeElement as HTMLElement;
    const href = (name: string) =>
      [...el.querySelectorAll<HTMLAnchorElement>('[data-role="costs"] a')].find((a) => text(a) === name)?.getAttribute('href');
    expect(href('Wages')).toBe('/labour/payroll?from=2026-02-01&to=2026-02-28');
  });
  it('names the session of a picked day when only one is shown', async () => {
    const r = report();
    r.buckets = [{ ...r.buckets[0], key: '2026-09-14', session: 'all' }];
    const f = await mount(async () => r);
    await go(f, { view: 'month', on: '2026-09-01', detailOn: '2026-09-14', detailSession: 'all', session: 'morning' });
    const el = f.nativeElement as HTMLElement;
    expect(text(el.querySelector('[data-role="selection-bar"]'))).toContain('Mon 14 Sep · Morning only');
    expect(text(el.querySelector('[data-role="takers"]'))).toContain('Mon 14 Sep · Morning only');
    await go(f, { view: 'month', on: '2026-09-01', detailOn: '2026-09-14', detailSession: 'all' });
    expect(text(el.querySelector('[data-role="selection-bar"]'))).toContain('Mon 14 Sep only');
  });

  // Today is Thursday 24 December 2026 in this file.
  it('stops at the period that holds today', async () => {
    const f = await mount(async () => report());
    const next = () => (f.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.step')[1];
    const press = async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: ']' }));
      await settle(f);
    };
    for (const [view, on] of [['day', '2026-12-24'], ['week', '2026-12-21'], ['month', '2026-12-01']]) {
      await go(f, { view, on });
      expect(next().disabled, view).toBe(true);
      await press();
      expect(f.componentInstance.q().on, view).toBe(on);
    }
    // One step back from it, Next lands inside the current week and never after today.
    await go(f, { view: 'week', on: '2026-12-19' });
    expect(next().disabled).toBe(false);
    await press();
    expect(f.componentInstance.q().on).toBe('2026-12-24');
  });
  it('says a later period has not started, and shows no figures for it', async () => {
    const f = await mount(async () => {
      const r = report();
      r.scope = { ...r.scope, view: 'month', from: '2027-02-01', to: '2027-02-28', notStarted: true };
      return r;
    });
    await go(f, { view: 'month', on: '2027-02-01' });
    const el = f.nativeElement as HTMLElement;
    expect(text(el.querySelector('[data-role="not-started"]'))).toContain('February 2027 has not started yet');
    expect(el.textContent).not.toContain('In progress');
    for (const gone of ['section[aria-label="Period totals"]', '[data-role="to-review"]', '[data-role="costs"]']) expect(el.querySelector(gone), gone).toBeNull();
    el.querySelector<HTMLButtonElement>('[data-role="not-started"] button')!.click();
    await settle(f);
    expect(f.componentInstance.q().on).toBe('2026-12-24');
    expect(f.componentInstance.q().view).toBe('month');
  });

  describe('typing a date', () => {
    const open = async () => {
      const f = await mount(async () => report());
      await go(f, { view: 'day', on: '2026-11-20' });
      const input = (f.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.period-name input')!;
      /** What the browser does for one key: the key, then a change with the date so far ('' when incomplete). */
      const type = async (key: string, value: string) => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        input.value = value;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await settle(f);
      };
      const on = () => f.componentInstance.q().on;
      return { f, input, type, on };
    };
    it('waits for Enter, so a half-typed date never opens another month', async () => {
      const { f, input, type, on } = await open();
      await type('0', '');
      expect(on()).toBe('2026-11-20');
      // What is being typed can be seen.
      expect(input.classList.contains('is-typing')).toBe(true);
      await type('5', '2026-11-05');
      expect(on()).toBe('2026-11-20');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await settle(f);
      expect(on()).toBe('2026-11-05');
      expect(input.classList.contains('is-typing')).toBe(false);
    });
    it('takes the date on leaving the field, and puts the old one back when it is no date', async () => {
      const { f, input, type, on } = await open();
      await type('2', '0002-11-20');
      input.dispatchEvent(new Event('blur'));
      await settle(f);
      expect(on()).toBe('2026-11-20');
      expect(input.value).toBe('2026-11-20');
      await type('1', '2026-10-20');
      input.dispatchEvent(new Event('blur'));
      await settle(f);
      expect(on()).toBe('2026-10-20');
    });
    it('Escape keeps the date that was there', async () => {
      const { f, input, type, on } = await open();
      await type('3', '2026-11-03');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      input.dispatchEvent(new Event('blur'));
      await settle(f);
      expect([on(), input.value]).toEqual(['2026-11-20', '2026-11-20']);
    });
    it('ends the typing when the field is pressed, so the calendar it opens applies at once', async () => {
      const { f, input, type, on } = await open();
      await type('3', '2026-11-03');
      input.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      await settle(f);
      expect(on()).toBe('2026-11-03');
      input.value = '2026-11-09';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await settle(f);
      expect(on()).toBe('2026-11-09');
    });
    it('takes a day picked from the calendar at once', async () => {
      const { f, input, on } = await open();
      input.value = '2026-11-09';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await settle(f);
      expect(on()).toBe('2026-11-09');
      expect(input.max).toBe('2026-12-24');
    });
  });
});

function jasmineLike(o: Record<string, unknown>) {
  return expect.objectContaining(o);
}

describe('analytics page: finding your way', () => {
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const settle = async (f: Awaited<ReturnType<typeof mount>>) => {
    await new Promise((r) => setTimeout(r, 0));
    await f.whenStable();
    f.detectChanges();
  };
  const go = async (f: Awaited<ReturnType<typeof mount>>, queryParams: Record<string, string>) => {
    await TestBed.inject(Router).navigate([], { queryParams });
    await settle(f);
  };
  const press = async (f: Awaited<ReturnType<typeof mount>>, label: string) => {
    ([...f.nativeElement.querySelectorAll('.period-bar button')] as HTMLButtonElement[]).find((b) => text(b) === label)!.click();
    await settle(f);
  };
  const place = (f: Awaited<ReturnType<typeof mount>>) => {
    const { view, on, session, detailOn, detailSession } = f.componentInstance.q();
    return { view, on, session, detailOn, detailSession };
  };
  /** December, with the 10th picked on the chart. */
  const picked = { view: 'month', on: '2026-12-01', detailOn: '2026-12-10', detailSession: 'all' };

  it('Day opens the day picked on the chart', async () => {
    const f = await mount(async () => report());
    await go(f, picked);
    await press(f, 'Day');
    expect(place(f)).toEqual({ view: 'day', on: '2026-12-10', session: 'all', detailOn: '', detailSession: '' });
  });
  it('Week opens the week of the picked day, with the day still picked', async () => {
    const f = await mount(async () => report());
    await go(f, picked);
    await press(f, 'Week');
    expect(place(f)).toEqual({ view: 'week', on: '2026-12-10', session: 'all', detailOn: '2026-12-10', detailSession: 'all' });
  });
  it('Month opens the month of the picked day when a week holds two', async () => {
    const f = await mount(async () => report());
    await go(f, { view: 'week', on: '2026-12-01', detailOn: '2026-11-30', detailSession: 'all' });
    await press(f, 'Month');
    expect(place(f)).toEqual({ view: 'month', on: '2026-11-30', session: 'all', detailOn: '2026-11-30', detailSession: 'all' });
  });
  it('Week from a day keeps the day and lets go of the session picked in it', async () => {
    const f = await mount(async () => report());
    await go(f, { view: 'day', on: '2026-12-10', detailOn: '2026-12-10', detailSession: 'morning' });
    await press(f, 'Week');
    expect(place(f)).toEqual({ view: 'week', on: '2026-12-10', session: 'all', detailOn: '', detailSession: '' });
  });
  it('Morning keeps the picked day, except in a day, where the pick is a session', async () => {
    const f = await mount(async () => report());
    await go(f, picked);
    await press(f, 'Morning');
    expect(place(f)).toEqual({ ...picked, session: 'morning' });
    await go(f, { view: 'day', on: '2026-12-10', detailOn: '2026-12-10', detailSession: 'evening' });
    await press(f, 'Morning');
    expect(place(f)).toEqual({ view: 'day', on: '2026-12-10', session: 'morning', detailOn: '', detailSession: '' });
  });

  const hrefs = (f: Awaited<ReturnType<typeof mount>>, role: string) =>
    Object.fromEntries([...(f.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>(`[data-role="${role}"] a`)].map((a) => [text(a), a.getAttribute('href')]));
  it('a feed opens its own purchases, of the period or the picked day', async () => {
    const r = report();
    r.scope = { ...r.scope, view: 'month', on: '2026-09-01', from: '2026-09-01', to: '2026-09-30' };
    r.buckets = [{ ...r.buckets[0], key: '2026-09-14', session: 'all' }];
    const f = await mount(async () => r);
    await go(f, { view: 'month', on: '2026-09-01' });
    expect(hrefs(f, 'costs')['Khal']).toBe('/feed/purchases?item=k&from=2026-09-01&to=2026-09-30');
    await go(f, { view: 'month', on: '2026-09-01', detailOn: '2026-09-14', detailSession: 'all' });
    expect(hrefs(f, 'costs')['Chokar']).toBe('/feed/purchases?item=c&from=2026-09-14&to=2026-09-14');
  });
  it('a buyer opens at the month being looked at', async () => {
    const r = report();
    r.buckets = [{ ...r.buckets[0], key: '2026-08-31', on: '2026-08-31', session: 'all' }];
    const f = await mount(async () => r);
    await go(f, { view: 'week', on: '2026-09-02' });
    expect(hrefs(f, 'takers')['Buyer']).toBe('/milk/buyers/b?month=2026-09');
    await go(f, { view: 'week', on: '2026-09-02', detailOn: '2026-08-31', detailSession: 'all' });
    expect(hrefs(f, 'takers')['Buyer']).toBe('/milk/buyers/b?month=2026-08');
  });

  describe('coming back', () => {
    let main: HTMLElement;
    const scrolledTo = vi.fn();
    beforeEach(() => {
      main = document.createElement('main');
      main.scrollTo = scrolledTo as never;
      document.body.append(main);
      scrolledTo.mockClear();
    });
    afterEach(() => main.remove());
    /** A first visit, scrolled down with the days table open, then left. */
    const visit = async () => {
      const f = await mount(async () => report());
      f.componentInstance.showData.set(true);
      await settle(f);
      main.scrollTop = 640;
      main.dispatchEvent(new Event('scroll'));
      f.destroy();
      TestBed.resetTestingModule();
    };
    const arrive = async (trigger: 'popstate' | 'imperative') => {
      const spy = vi.spyOn(Router.prototype, 'getCurrentNavigation').mockReturnValue({ trigger } as never);
      const f = await mount(async () => report());
      await settle(f);
      spy.mockRestore();
      return f;
    };
    it('Back returns to the same place, with the days table still open', async () => {
      await visit();
      const f = await arrive('popstate');
      expect(f.componentInstance.showData()).toBe(true);
      expect(scrolledTo).toHaveBeenCalledWith({ top: 640 });
      // Once: a later load must not pull the page back.
      scrolledTo.mockClear();
      f.componentInstance.refresh();
      await settle(f);
      expect(scrolledTo).not.toHaveBeenCalled();
    });
    it('a link opens it at the top with the table closed, and forgets the old place', async () => {
      await visit();
      const f = await arrive('imperative');
      expect(f.componentInstance.showData()).toBe(false);
      f.destroy();
      TestBed.resetTestingModule();
      await arrive('popstate');
      expect(scrolledTo).not.toHaveBeenCalled();
    });
  });
});
