import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FeedPage } from './feed-page';
import { ApiError, RegistryApi } from '../api';
import { DraftRegistry } from '../draft-registry';
import { Session } from '../session';
import { feedDay } from '../feed-format';
import { blankFeed, type FeedOverview } from '../feed-model';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const row = (id: string) => ({ ...blankFeed(), id });
const revisions = (id: string) => [{ id, revision: 1, operation: 'create', recorded_at: '2026-10-05', before_json: '{}', after_json: '{}', provenance: '{}' }];
const overview = (from: string): FeedOverview => ({ from, to: '2026-10-05', days: [], recorded: 0, partial: 0,
  unrecorded: 0, month_only_left_out: 0, assessments: {}, own_days: 0, purchased_days: 0, mixed_days: 0, purchase_cost_minor: 0,
  unknown_costs: 0, expense_cost_minor: 0, crops: [], quantities: [] });

describe('feed page revision history ownership', () => {
  let read: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    read = vi.fn().mockResolvedValue([]);
    TestBed.configureTestingModule({ providers: [provideRouter([]),
      { provide: RegistryApi, useValue: { feedGet: read } },
      { provide: ActivatedRoute, useValue: {
        paramMap: of(convertToParamMap({})),
        snapshot: { data: { feedMode: 'crops' }, paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({}) },
      } },
    ] });
  });

  it.each(['success', 'failure'])('ignores an older history %s after a newer selection', async outcome => {
    const f = TestBed.createComponent(FeedPage); await f.whenStable();
    const c = f.componentInstance;
    const old = deferred<ReturnType<typeof revisions>>();
    read.mockReturnValueOnce(old.promise).mockResolvedValueOnce(revisions('expense'));
    c.revisions.set(revisions('previous'));
    c.error.set('previous failure');
    const pending = c.showRevisions(row('crop'), 'crops');
    expect(c.revisions()).toEqual([]); expect(c.error()).toBe('');
    await c.showRevisions(row('expense'), 'expenses');
    if (outcome === 'success') old.resolve(revisions('crop'));
    else old.reject(new Error('obsolete history failure'));
    await pending; await f.whenStable();
    expect(c.revisions()).toEqual(revisions('expense'));
    expect(c.error()).toBe('');
  });

  it.each(['reload', 'destroy'])('invalidates pending history on %s', async action => {
    const f = TestBed.createComponent(FeedPage); await f.whenStable();
    const c = f.componentInstance, old = deferred<ReturnType<typeof revisions>>();
    read.mockReturnValueOnce(old.promise);
    const pending = c.showRevisions(row('crop'), 'crops');
    if (action === 'reload') await c.load(); else f.destroy();
    old.resolve(revisions('obsolete')); await pending;
    expect(c.revisions()).toEqual([]);
  });

  it.each(['success', 'failure'])('keeps the latest selected range after an older %s', async outcome => {
    const f = TestBed.createComponent(FeedPage); await f.whenStable();
    const c = f.componentInstance, old = deferred<FeedOverview>();
    c.overview.set(overview('2026-10-01'));
    c.error.set('previous error');
    read.mockReturnValueOnce(old.promise).mockResolvedValueOnce(overview('2026-10-04'));
    c.from = '2026-10-03';
    const pending = c.loadRange();
    expect(c.rangeLoading()).toBe(true); expect(c.overview()).toBeNull(); expect(c.error()).toBe('');
    c.from = '2026-10-04'; await c.loadRange();
    if (outcome === 'success') old.resolve(overview('2026-10-03'));
    else old.reject(new Error('obsolete range failure'));
    await pending;
    expect(c.from).toBe('2026-10-04'); expect(c.overview()?.from).toBe('2026-10-04');
    expect(c.error()).toBe(''); expect(c.rangeLoading()).toBe(false);
  });

  it('does not publish a range after the page reloads', async () => {
    const f = TestBed.createComponent(FeedPage); await f.whenStable();
    const c = f.componentInstance, old = deferred<FeedOverview>();
    read.mockReturnValueOnce(old.promise);
    const pending = c.loadRange(); await c.load();
    old.resolve(overview('2026-10-03')); await pending;
    expect(c.overview()).toBeNull(); expect(c.rangeLoading()).toBe(false);
  });
});

describe('feed lists', () => {
  const setup = (mode: string, rows: unknown[]) => {
    TestBed.configureTestingModule({ providers: [provideRouter([]),
      { provide: RegistryApi, useValue: { feedGet: vi.fn().mockResolvedValue(rows) } },
      { provide: ActivatedRoute, useValue: {
        paramMap: of(convertToParamMap({})),
        snapshot: { data: { feedMode: mode }, paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({}) },
      } },
    ] });
    return TestBed.createComponent(FeedPage);
  };

  it('the catalogue lists every item -- items carry no date to filter on', async () => {
    const f = setup('items', [{ ...row('b'), label: 'Silage' }, { ...row('a'), label: 'Khall', archived: true }, { ...row('c'), label: 'Bhoosa' }]);
    await f.whenStable(); f.detectChanges();
    expect(f.componentInstance.filtered().map((r) => r.label)).toEqual(['Bhoosa', 'Silage', 'Khall']);
    expect(f.nativeElement.querySelectorAll('[data-role="feed-table-items"] tbody tr').length).toBe(3);
  });

  it('purchases are newest first; crops still cutting come first', async () => {
    const f = setup('purchases', [{ ...row('1'), on: '2026-11-01' }, { ...row('2'), on: '2026-11-06' }]);
    await f.whenStable();
    expect(f.componentInstance.filtered().map((r) => r.id)).toEqual(['2', '1']);
    TestBed.resetTestingModule();
    const m = setup('purchases', [{ ...row('1'), item_id: 'item', on: '2026-11-01', on_precision: 'month' }]);
    await m.whenStable(); m.detectChanges();
    expect(m.nativeElement.querySelector('[data-role="feed-table-purchases"] tbody td').textContent).toBe('Nov 2026');
    m.componentInstance.from = '2026-11-20';
    expect(m.componentInstance.filtered().length).toBe(1);
    TestBed.resetTestingModule();
    const g = setup('crops', [
      { ...row('x'), label: 'Old', status: 'finished' },
      { ...row('y'), label: 'Maize', status: 'cutting' },
      { ...row('z'), label: 'Berseem', status: 'growing' },
    ]);
    await g.whenStable();
    expect(g.componentInstance.filtered().map((r) => r.id)).toEqual(['y', 'z', 'x']);
  });
});

describe('removing a feed record', () => {
  // A sale has a crop too, so "has a crop" cannot mean "is an expense".
  it.each([
    ['sales', { crop_id: 'crop', buyer: 'Buyer A', kanals: 5 }, 'Sale · Buyer A'],
    ['sale_payments', { sale_id: 'sale', on: '2026-12-01', amount_minor: 300000 }, `Payment · Buyer A · ${feedDay('2026-12-01')} · Rs 3,000.00`],
    ['expenses', { crop_id: 'crop', on: '2026-12-01' }, `Expense · ${feedDay('2026-12-01')}`],
    ['purchases', { item_id: 'item', on: '2026-12-01' }, `Purchase · ${feedDay('2026-12-01')}`],
    ['purchases', { item_id: 'item', on: '2026-11-01', on_precision: 'month' }, 'Purchase · Nov 2026'],
  ] as const)('sends %s to its own route and names it', async (entity, fields, named) => {
    const feedWrite = vi.fn().mockResolvedValue({ removed: 'record' });
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }]),
      { provide: RegistryApi, useValue: { feedGet: vi.fn().mockResolvedValue([]), feedWrite } },
      { provide: ActivatedRoute, useValue: {
        paramMap: of(convertToParamMap({})),
        snapshot: { data: { feedMode: 'crops' }, paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({}) },
      } },
    ] });
    TestBed.inject(Session).set('direct_entry', 'farmer');
    const confirm = vi.spyOn(TestBed.inject(DraftRegistry), 'confirm').mockResolvedValue(true);
    const f = TestBed.createComponent(FeedPage); await f.whenStable();
    f.componentInstance.detail.set({ ...row('crop'), sales: [{ ...row('sale'), buyer: 'Buyer A' }] } as never);
    await f.componentInstance.startRemoval({ ...row('record'), revision: 3, ...fields }, entity);
    expect(confirm.mock.calls[0][1]).toContain(named);
    expect(feedWrite.mock.calls[0][0]).toBe(`${entity}/record/delete`);
    expect(feedWrite.mock.calls[0][1]).toMatchObject({ revision: 3 });
  });
});

describe('a refused removal', () => {
  it('takes the reader to the reason, which sits at the top of a long page', async () => {
    const feedWrite = vi.fn().mockRejectedValue(new Error('This sale has payments.'));
    TestBed.configureTestingModule({ providers: [provideRouter([]),
      { provide: RegistryApi, useValue: { feedGet: vi.fn().mockResolvedValue([]), feedWrite } },
      { provide: ActivatedRoute, useValue: {
        paramMap: of(convertToParamMap({})),
        snapshot: { data: { feedMode: 'crops' }, paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({}) },
      } },
    ] });
    TestBed.inject(Session).set('direct_entry', 'farmer');
    vi.spyOn(TestBed.inject(DraftRegistry), 'confirm').mockResolvedValue(true);
    const f = TestBed.createComponent(FeedPage);
    document.body.append(f.nativeElement);
    await f.whenStable();
    await f.componentInstance.startRemoval({ ...row('record'), revision: 3, buyer: 'Buyer A', kanals: 5 }, 'sales');
    await f.whenStable(); f.detectChanges(); await f.whenStable();
    const panel = f.nativeElement.querySelector('[data-role="feed-removal"]') as HTMLElement;
    expect(panel.textContent).toContain('This sale has payments.');
    expect(panel.textContent).toContain('Sale · Buyer A · 5 kanals');
    expect(document.activeElement).toBe(panel);
    f.nativeElement.remove();
  });
});

describe('fodder sales on the overview', () => {
  it('shows sold and owed only for a crop with sales', async () => {
    const summary = { sales: 1, unrated: 0, kanals_sold: 8, kanals_total: 24, kanals_kept: 16, kanals_over: 0,
      due_minor: 800000, paid_minor: 600000, owed_minor: 200000, credit_minor: 0, expense_minor: 0, net_minor: 800000 };
    const crops = [{ ...row('a'), label: 'Berseem', sales_summary: summary },
      { ...row('b'), label: 'Maize', sales_summary: { ...summary, sales: 0, due_minor: 0, owed_minor: 0 } },
      { ...row('c'), label: 'Oats', sales_summary: { ...summary, unrated: 1, kanals_sold: 5, due_minor: 0, owed_minor: 0 } }];
    TestBed.configureTestingModule({ providers: [provideRouter([]),
      { provide: RegistryApi, useValue: { feedGet: vi.fn((path: string) =>
        Promise.resolve(path.startsWith('overview') ? { ...overview('2026-12-01'), crops } : [])) } },
      { provide: ActivatedRoute, useValue: {
        paramMap: of(convertToParamMap({})),
        snapshot: { data: { feedMode: 'overview' }, paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({}) },
      } },
    ] });
    const f = TestBed.createComponent(FeedPage); await f.whenStable(); f.detectChanges();
    const shown = (f.nativeElement.textContent as string).replace(/\s+/g, ' ');
    expect(shown).toContain('Rs 8,000.00 sold · Rs 2,000.00 owed');
    expect(shown).toContain('5 kanals sold · rate not agreed');
    expect(shown.match(/ sold/g)?.length).toBe(2);
    expect(shown).not.toContain('Rs 0.00 sold');
  });
});

describe('the overview figures say what they count', () => {
  const show = async (over: Partial<FeedOverview>) => {
    TestBed.configureTestingModule({ providers: [provideRouter([]),
      { provide: RegistryApi, useValue: { feedGet: vi.fn((path: string) =>
        Promise.resolve(path.startsWith('overview') ? { ...overview('2026-10-01'), ...over } : [])) } },
      { provide: ActivatedRoute, useValue: {
        paramMap: of(convertToParamMap({})),
        snapshot: { data: { feedMode: 'overview' }, paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({}) },
      } },
    ] });
    const f = TestBed.createComponent(FeedPage); await f.whenStable(); f.detectChanges();
    const figure = (role: string) =>
      (f.nativeElement.querySelector(`[data-role="${role}"]`)!.textContent as string).replace(/\s+/g, ' ');
    return { f, figure };
  };
  const bought = (unmeasured: number) => [{ item_id: 'khal', unit: 'kg', quantity: 400, unmeasured }];

  it('a purchase nobody knows the price of is unknown, never Rs 0.00', async () => {
    const { figure } = await show({ unknown_costs: 1, purchase_cost_minor: 0, quantities: bought(0) });
    expect(figure('purchase-costs')).toContain('Cost unknown');
    expect(figure('purchase-costs')).not.toContain('Rs 0.00');
  });
  it('says when a month-only purchase was left out of part of its month', async () => {
    const some = await show({ purchase_cost_minor: 4350000, quantities: bought(0), month_only_left_out: 1 });
    expect(some.figure('purchase-costs')).toContain('1 purchase known only by its month left out: these dates cover part of that month');
    TestBed.resetTestingModule();
    const only = await show({ quantities: [], month_only_left_out: 2 });
    expect(only.figure('purchase-costs')).toContain('2 purchases known only by their month left out');
    expect(only.figure('purchase-costs')).not.toContain('No purchases in these dates');
  });
  it('no purchases is said as that, not as every total being known', async () => {
    const { figure } = await show({});
    expect(figure('purchase-costs')).toContain('No purchases in these dates');
    expect(figure('purchase-costs')).not.toContain('Every purchase total is known');
  });
  it('a known total still shows, with what it leaves out', async () => {
    const { figure } = await show({ unknown_costs: 1, purchase_cost_minor: 4350000, quantities: bought(0) });
    expect(figure('purchase-costs')).toContain('Rs 43,500.00');
    expect(figure('purchase-costs')).toContain('1 purchase with an unknown total, not included');
  });
  it('crop costs in the range and each crop\'s all-time costs are told apart', async () => {
    const { f, figure } = await show({ expense_cost_minor: 550000,
      crops: [{ ...row('a'), label: 'Berseem', expense_minor: 3170000, supply_days: ['2026-10-02'] }] });
    expect(figure('crop-costs')).toContain('In these dates only');
    expect((f.nativeElement.textContent as string).replace(/\s+/g, ' ')).toContain('All time: Rs 31,700.00 spent');
  });
  it('the purchases link opens the range on screen, not dates typed but not applied', async () => {
    const { f } = await show({});
    f.componentInstance.from = '2026-10-03';
    f.componentRef.changeDetectorRef.markForCheck(); f.detectChanges();
    expect(f.nativeElement.querySelector('[data-role="purchase-costs"] a').getAttribute('href')).toContain('from=2026-10-01');
  });
});

describe('feed load failures', () => {
  it('show the reason without the name of the error', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]),
      { provide: RegistryApi, useValue: { feedGet: vi.fn().mockRejectedValue(new ApiError({ error: 'x', message: 'Could not reach the server. Is it running?' }, false)) } },
      { provide: ActivatedRoute, useValue: {
        paramMap: of(convertToParamMap({})),
        snapshot: { data: { feedMode: 'crops' }, paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({}) },
      } },
    ] });
    const f = TestBed.createComponent(FeedPage); await f.whenStable();
    expect(f.componentInstance.error()).toBe('Could not reach the server. Is it running?');
  });
});

describe('history that cannot be read', () => {
  it('says so where the history was opened, and stops saying it is loading', async () => {
    const crop = { ...row('crop'), label: 'Berseem', expenses: [], sales: [], supply_days: [] };
    TestBed.configureTestingModule({ providers: [provideRouter([]),
      { provide: RegistryApi, useValue: { feedGet: vi.fn((path: string) => path.endsWith('/revisions')
        ? Promise.reject(new ApiError({ error: 'x', message: 'Could not reach the server.' }, false))
        : Promise.resolve(path.startsWith('crops/') ? crop : [])) } },
      { provide: ActivatedRoute, useValue: {
        paramMap: of(convertToParamMap({ id: 'crop' })),
        snapshot: { data: { feedMode: 'crops' }, paramMap: convertToParamMap({ id: 'crop' }), queryParamMap: convertToParamMap({}) },
      } },
    ] });
    const f = TestBed.createComponent(FeedPage); await f.whenStable();
    await f.componentInstance.showRevisions(row('crop')); await f.whenStable();
    const panel = f.nativeElement.querySelector('[data-role="feed-history"]').textContent;
    expect(panel).toContain('Could not reach the server.');
    expect(panel).not.toContain('Loading history');
  });
});
