import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ChangeDetectorRef, provideZonelessChangeDetection } from '@angular/core';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { FeedEditor } from "./feed-editor/feed-editor";
import { FeedDailyScreen } from "./feed-daily/feed-daily";
import { RegistryApi, ApiError } from './api';
import { Session } from './session';
import { blankFeed } from './feed-model';
import { DraftRegistry } from './draft-registry';
import { farmToday } from './today';
const on = '2026-09-10';
// The fixtures are dated September 2026, and the app adds the year to any date outside
// the current farm year. So "today" is fixed here: 24 December 2026, 12:00 on the farm.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T07:00:00Z') }));
afterEach(() => vi.useRealTimers());
async function settle(f: ComponentFixture<unknown>) {
  await new Promise((r) => setTimeout(r, 0));
  await f.whenStable();
  f.detectChanges();
}
function field(f: ComponentFixture<unknown>, name: string, value: string) {
  const el = f.nativeElement.querySelector(`[name="${name}"]`) as HTMLInputElement;
  el.value = value;
  el.dispatchEvent(new Event('input'));
  f.detectChanges();
}
describe('feed editor', () => {
  let write: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    write = vi.fn().mockResolvedValue({ ...blankFeed(), id: 'saved', revision: 1 });
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: RegistryApi, useValue: { feedWrite: write } },
      ],
    });
  });
  it('preserves entered values through provenance setup and refuses Enter without setup', async () => {
    const f = TestBed.createComponent(FeedEditor);
    f.componentRef.setInput('entity', 'items');
    await settle(f);
    field(f, 'label', 'My fodder');
    await f.componentInstance.save();
    expect(write).not.toHaveBeenCalled();
    const s = TestBed.inject(Session);
    s.requestSetup();
    s.set('recall', 'farmer');
    await settle(f);
    expect(f.componentInstance.draft.label).toBe('My fodder');
    expect(f.nativeElement.querySelector('[name="label"]').value).toBe('My fodder');
  });
  it('records per-40 kg agreement in paisa without inferring bags', async () => {
    const f = TestBed.createComponent(FeedEditor);
    f.componentRef.setInput('entity', 'purchases');
    TestBed.inject(Session).set('direct_entry', 'farmer');
    await settle(f);
    Object.assign(f.componentInstance.draft, {
      on,
      item_id: 'silage',
      quantity: 400,
      unit: 'kg',
      pricing: 'rate',
      basis_quantity: 40,
      basis_unit: 'kg',
    });
    f.componentInstance.rate = 2000;
    f.componentInstance.transport = 100;
    await f.componentInstance.save();
    const b = write.mock.calls[0][1];
    expect(b.quantity).toBe(400);
    expect(b.unit).toBe('kg');
    expect(b.basis_quantity).toBe(40);
    expect(b.basis_price_minor).toBe(200000);
    expect(b.transport_minor).toBe(10000);
  });
  it('blocks an incomplete optional crop date instead of erasing it', async () => {
    const f = TestBed.createComponent(FeedEditor);
    f.componentRef.setInput('entity', 'crops');
    TestBed.inject(Session).set('recall', 'farmer');
    await settle(f);
    const date = f.nativeElement.querySelector('[data-role="date-text"]') as HTMLInputElement;
    date.value = 'sometime in spring';
    date.dispatchEvent(new Event('input'));
    f.detectChanges();
    await f.componentInstance.save();
    expect(write).not.toHaveBeenCalled();
    expect(f.componentInstance.localError).toContain('Finish or clear');
    date.value = '2025';
    date.dispatchEvent(new Event('input'));
    f.detectChanges();
    await f.componentInstance.save();
    expect(write.mock.calls[0][1].sowing_on).toBe('2025-01-01');
    expect(write.mock.calls[0][1].sowing_precision).toBe('year');
  });
  it('keeps form values and retry key after a server refusal', async () => {
    write.mockRejectedValue(
      new ApiError({ error: 'feed_conflict', message: 'Reload and review.' }, true),
    );
    const f = TestBed.createComponent(FeedEditor);
    f.componentRef.setInput('entity', 'items');
    TestBed.inject(Session).set('direct_entry', 'farmer');
    await settle(f);
    field(f, 'label', 'Khall');
    await f.componentInstance.save();
    await f.componentInstance.save();
    expect(write.mock.calls[0][2]).toBe(write.mock.calls[1][2]);
    expect(f.componentInstance.draft.label).toBe('Khall');
  });
});
describe('fodder sale and payment forms', () => {
  let write: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    write = vi.fn().mockResolvedValue({ ...blankFeed(), id: 'saved', revision: 1 });
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: RegistryApi, useValue: { feedWrite: write } },
      ],
    });
  });
  const open = async (inputs: Record<string, unknown>) => {
    const f = TestBed.createComponent(FeedEditor);
    for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    TestBed.inject(Session).set('direct_entry', 'farmer');
    await settle(f);
    return f;
  };
  const stored = { ...blankFeed(), id: 'sale', revision: 1, crop_id: 'crop', buyer: 'Buyer A', kanals: 5,
    rate_minor: 100000, agreed_on: '2026-11-01', agreed_precision: 'month' };

  it('sends a sale in paisa with its crop', async () => {
    const f = await open({ entity: 'sales', cropId: 'crop' });
    field(f, 'buyer', 'Buyer A');
    field(f, 'kanals', '5');
    field(f, 'kanalRate', '1000');
    await f.componentInstance.save();
    expect(write.mock.calls[0][0]).toBe('sales');
    expect(write.mock.calls[0][1]).toMatchObject({ crop_id: 'crop', buyer: 'Buyer A', kanals: 5, rate_minor: 100000 });
  });
  it('sends a blank rate as null, never zero', async () => {
    const f = await open({ entity: 'sales', cropId: 'crop' });
    expect(f.nativeElement.textContent).toContain('One rate for the whole season. Leave it blank until it is agreed.');
    field(f, 'buyer', 'Buyer A');
    field(f, 'kanals', '2.5');
    await f.componentInstance.save();
    expect(write.mock.calls[0][1]).toMatchObject({ kanals: 2.5, rate_minor: null, agreed_on: null });
  });
  it('clearing a saved rate sends null', async () => {
    const f = await open({ entity: 'sales', cropId: 'crop', record: stored });
    field(f, 'kanalRate', '');
    await f.componentInstance.save();
    expect(write.mock.calls[0][1].rate_minor).toBeNull();
  });
  it('keeps the stored rate and approximate date when only the notes are corrected', async () => {
    const f = await open({ entity: 'sales', cropId: 'crop', record: stored });
    field(f, 'notes', 'By the canal');
    await f.componentInstance.save();
    expect(write.mock.calls[0][0]).toBe('sales/sale');
    expect(write.mock.calls[0][1]).toMatchObject({ rate_minor: 100000, agreed_on: '2026-11-01', agreed_precision: 'month' });
  });
  it('blocks an unfinished agreed date instead of dropping it', async () => {
    const f = await open({ entity: 'sales', cropId: 'crop' });
    field(f, 'buyer', 'Buyer A');
    field(f, 'kanals', '5');
    const date = f.nativeElement.querySelector('[data-role="date-text"]') as HTMLInputElement;
    date.value = 'sometime';
    date.dispatchEvent(new Event('input'));
    f.detectChanges();
    await f.componentInstance.save();
    expect(write).not.toHaveBeenCalled();
    expect(f.componentInstance.localError).toContain('Finish or clear the Agreed date');
  });
  it('sends a payment for its sale', async () => {
    const f = await open({ entity: 'sale_payments', saleId: 'sale' });
    field(f, 'on', on);
    field(f, 'amount', '3000');
    expect(f.componentInstance.draft.method).toBe('cash');
    await f.componentInstance.save();
    expect(write.mock.calls[0][0]).toBe('sale_payments');
    expect(write.mock.calls[0][1]).toMatchObject({ sale_id: 'sale', on, amount_minor: 300000, method: 'cash' });
  });
  it('corrects a bank payment without turning it into cash', async () => {
    const f = await open({ entity: 'sale_payments', saleId: 'sale',
      record: { ...blankFeed(), id: 'pay', revision: 1, sale_id: 'sale', on, amount_minor: 300000, method: 'bank' } });
    field(f, 'amount', '3500');
    await f.componentInstance.save();
    expect(write.mock.calls[0][1]).toMatchObject({ sale_id: 'sale', amount_minor: 350000, method: 'bank' });
  });
  it('names the record on its button and heading', async () => {
    const sale = await open({ entity: 'sales', cropId: 'crop' });
    expect(sale.nativeElement.textContent).toContain('Save sale');
    const pay = await open({ entity: 'sale_payments', saleId: 'sale' });
    expect(pay.nativeElement.textContent).toContain('Save payment');
  });
});

describe('daily feeding', () => {
  let write: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    write = vi.fn();
    const read = vi.fn((p: string) =>
      Promise.resolve(
        p.startsWith('daily/on/')
          ? null
          : p.startsWith('recipients')
            ? {
                herd: [{ id: 'BD-0001', name: 'Kali' }],
                milking: [{ id: 'BD-0001', name: 'Kali' }],
              }
            : [],
      ),
    );
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of({}), snapshot: { paramMap: { get: () => on } } },
        },
        { provide: RegistryApi, useValue: { feedGet: read, feedWrite: write } },
      ],
    });
  });
  it('ignores history from a previous feeding account', async () => {
    const f = TestBed.createComponent(FeedDailyScreen);
    await settle(f);
    const c = f.componentInstance;
    c.originalId = 'old';
    let resolve!: (rows: any[]) => void;
    vi.spyOn(TestBed.inject(RegistryApi), 'feedGet').mockReturnValueOnce(new Promise(r => { resolve = r; }));
    const request = c.showRevisions();
    c.originalId = 'new';
    resolve([{ id: 'old-revision' }]); await request;
    expect(c.revisions()).toEqual([]);
  });
  it('untouched account cannot pass review, explicit unknown account can', async () => {
    const f = TestBed.createComponent(FeedDailyScreen);
    await settle(f);
    f.componentInstance.reviewDraft();
    expect(f.componentInstance.review).toBe(false);
    Object.assign(f.componentInstance.draft, {
      fresh_status: 'unknown',
      additional_status: 'unknown',
      assessment: 'unknown',
    });
    f.componentInstance.reviewDraft();
    expect(f.componentInstance.review).toBe(true);
    expect(write).not.toHaveBeenCalled();
  });
  it('nested purchase save preserves daily draft and does not implicitly add feeding', async () => {
    const f = TestBed.createComponent(FeedDailyScreen);
    await settle(f);
    const c = f.componentInstance;
    Object.assign(c.draft, {
      notes: 'Keep this draft',
      assessment: 'short',
      fresh_status: 'given',
    });
    c.addLine();
    const before = structuredClone(c.draft);
    c.nested = 'purchases';
    await c.nestedSaved({ ...blankFeed(), id: 'purchase' });
    expect(c.draft).toEqual(before);
    expect(c.purchaseSaved()).toBe('purchase');
    expect(write).not.toHaveBeenCalled();
  });
  it('choosing an animal never infers a quantity', async () => {
    const f = TestBed.createComponent(FeedDailyScreen);
    await settle(f);
    const c = f.componentInstance;
    c.addLine();
    const l = c.draft.lines[0];
    l.recipients = 'selected';
    c.toggleAnimal(l, 'BD-0001');
    expect(l.animal_ids).toEqual(['BD-0001']);
    expect(l.quantity).toBeNull();
  });
});

describe('saved feeding correction semantics', () => {
  it('keeps saved provenance, prevents unchanged/reverted saves, and explicitly discards on conflict', async () => {
    const record = {
      ...blankFeed(),
      id: 'feed-fixture',
      on: '2026-09-17',
      revision: 2,
      recorded_by: 'adnan',
      source_form: 'recall',
      source_ref: 'old notebook',
      notes: 'Original note',
      fresh_status: 'unknown',
      additional_status: 'unknown',
      assessment: 'unknown',
    };
    const latest = { ...record, revision: 3, notes: 'Another recorder updated this' };
    const read = vi.fn(async (path: string) =>
      path.startsWith('daily/on/')
        ? record
        : path.startsWith('recipients')
          ? { herd: [], milking: [] }
          : [],
    );
    const write = vi
      .fn()
      .mockRejectedValue(
        new ApiError({ error: 'feed_conflict', message: 'Original revision conflict' }, true),
      );
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of({}), snapshot: { paramMap: { get: () => record.on } } },
        },
        { provide: RegistryApi, useValue: { feedGet: read, feedWrite: write } },
      ],
    });
    TestBed.inject(Session).set('direct_entry', 'spec-review');
    const f = TestBed.createComponent(FeedDailyScreen);
    await settle(f);
    const c = f.componentInstance;
    expect(c.savedView).toBe(true);
    expect(f.nativeElement.textContent).toContain('recorded by adnan');
    expect(f.nativeElement.querySelector('button[type=submit]')).toBeNull();
    (Array.from(f.nativeElement.querySelectorAll('button')) as HTMLButtonElement[])
      .find((b) => b.textContent?.trim() === 'Edit account')!
      .click();
    await settle(f);
    c.reviewDraft();
    await c.save();
    expect(write).not.toHaveBeenCalled();
    c.draft.notes = 'Changed note';
    c.draft.notes = 'Original note';
    c.reviewDraft();
    expect(c.localError).toBe('No changes to save.');
    field(f, 'notes', 'Changed note');
    f.nativeElement
      .querySelector('form')
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle(f);
    expect(f.nativeElement.textContent).toContain(
      'This correction will be recorded by spec-review',
    );
    await c.save();
    expect(write.mock.calls[0][1].revision).toBe(2);
    expect(write.mock.calls[0][1].recorded_by).toBe('spec-review');
    expect(c.originalRecord!.recorded_by).toBe('adnan');
    expect(c.draft.notes).toBe('Changed note');
    c.latest.set(latest);
    const keep = c.adoptLatest();
    await new Promise((r) => setTimeout(r, 0));
    f.detectChanges();
    document.querySelector<HTMLButtonElement>('[data-role=keep-editing]')!.click();
    await keep;
    expect(c.draft.notes).toBe('Changed note');
    expect(c.draft.revision).toBe(2);
    const discard = c.adoptLatest();
    await new Promise((r) => setTimeout(r, 0));
    f.detectChanges();
    document.querySelector<HTMLButtonElement>('[data-role=discard-changes]')!.click();
    await discard;
    expect(c.draft.revision).toBe(3);
    expect(c.savedView).toBe(true);
  });
});

describe('feed conflict wire records', () => {
  for (const [entity, fields] of [
    ['items', { label: 'Grass', category: 'fresh_fodder', archived: false }],
    ['crops', { item_id: 'grass', plot: 'North', status: 'growing' }],
    ['expenses', { crop_id: 'crop', on, category: 'seed', amount_minor: 2500 }],
    ['purchases', { item_id: 'grass', on, goods_minor: 10000, transport_minor: 300, other_minor: 0 }],
    ['sales', { crop_id: 'crop', buyer: 'Buyer A', kanals: 5, rate_minor: 100000 }],
    ['sale_payments', { sale_id: 'sale', on, amount_minor: 2500, method: 'cash' }],
  ] as const) {
    it(`adopts ${entity} without creating invalid hidden money`, async () => {
      TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([]),
        { provide: RegistryApi, useValue: {} }] });
      const f = TestBed.createComponent(FeedEditor);
      f.componentRef.setInput('entity', entity);
      await f.whenStable();
      f.componentInstance.latest = { id: 'record', revision: 2, notes: null,
        source_form: 'direct_entry', recorded_by: 'tester', recorded_at: '', source_ref: null, ...fields } as any;
      await f.componentInstance.adoptLatest();
      for (const value of [f.componentInstance.rate, f.componentInstance.goods, f.componentInstance.amount,
        f.componentInstance.transport, f.componentInstance.other, f.componentInstance.kanalRate]) {
        expect(value === null || Number.isFinite(value)).toBe(true);
      }
      expect(f.componentInstance.draft.revision).toBe(2);
    });
  }
  it('renders a delayed conflict lookup failure without forced change detection', async () => {
    let reject!: (reason: Error) => void;
    const pending = new Promise((_, no) => { reject = no; });
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([]),
      { provide: RegistryApi, useValue: { feedGet: () => pending } }] });
    const f = TestBed.createComponent(FeedEditor);
    f.componentRef.setInput('entity', 'items');
    f.componentRef.setInput('record', { ...blankFeed(), id: 'item', label: 'Grass' });
    await f.whenStable();
    const lookup = f.componentInstance.compareLatest();
    await f.whenStable();
    reject(new Error('Latest revision unavailable'));
    await lookup;
    await f.whenStable();
    expect(f.nativeElement.textContent).toContain('Latest revision unavailable');
  });
});

it('ignores an older feed conflict result after a newer lookup', async () => {
  let resolve!: (value: unknown) => void;
  const old = new Promise(r => { resolve = r; });
  const latest = { ...blankFeed(), id: 'item', label: 'Current', revision: 3 };
  const feedGet = vi.fn().mockReturnValueOnce(old).mockResolvedValue(latest);
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([]),
    { provide: RegistryApi, useValue: { feedGet } }] });
  const f = TestBed.createComponent(FeedEditor);
  f.componentRef.setInput('entity', 'items');
  f.componentRef.setInput('record', { ...blankFeed(), id: 'item', label: 'Original' });
  await f.whenStable();
  const first = f.componentInstance.compareLatest();
  await f.componentInstance.compareLatest();
  resolve({ ...latest, revision: 2 }); await first;
  expect(f.componentInstance.latest?.revision).toBe(3);
  f.componentRef.setInput('record', { ...latest, id: 'other' });
  await f.whenStable();
  expect(f.componentInstance.latest).toBeNull();
});

it('preserves an adopted crop date before date controls emit', async () => {
  const feedWrite = vi.fn().mockResolvedValue({ ...blankFeed(), id: 'crop' });
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([]),
    { provide: RegistryApi, useValue: { feedWrite } }] });
  const f = TestBed.createComponent(FeedEditor);
  f.componentRef.setInput('entity', 'crops');
  await f.whenStable();
  TestBed.inject(Session).set('direct_entry', 'tester');
  const c = f.componentInstance;
  c.latest = { ...blankFeed(), id: 'crop', sowing_on: '2026-09-01', sowing_precision: 'month' } as any;
  await c.adoptLatest();
  c.draft.notes = 'Correction';
  c.dateEntries = {};
  await c.save();
  expect(feedWrite.mock.calls[0][1].sowing_on).toBe('2026-09-01');
  expect(feedWrite.mock.calls[0][1].sowing_precision).toBe('month');
});

it('an open removal closes when the day changes, so it cannot remove the other day', async () => {
  const days: Record<string, unknown> = {};
  for (const day of ['2026-09-16', '2026-09-17'])
    days[day] = { ...blankFeed(), id: 'feed-' + day, on: day, revision: 1, recorded_by: 'a', source_form: 'recall',
      fresh_status: 'unknown', additional_status: 'unknown', assessment: 'unknown' };
  let day = '2026-09-17';
  const params = new BehaviorSubject({});
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params, snapshot: { paramMap: { get: () => day } } } },
      {
        provide: RegistryApi,
        useValue: {
          feedGet: (path: string) =>
            Promise.resolve(
              path.startsWith('daily/on/') ? days[path.slice('daily/on/'.length)]
                : path.startsWith('recipients') ? { herd: [], milking: [] } : [],
            ),
          feedWrite: vi.fn(),
        },
      },
    ],
  });
  const f = TestBed.createComponent(FeedDailyScreen);
  await settle(f);
  await settle(f);
  expect(f.nativeElement.textContent).toContain('Saved account');
  f.componentInstance.removing = true;
  f.componentRef.injector.get(ChangeDetectorRef).markForCheck();
  await settle(f);
  expect(f.nativeElement.querySelector('[data-role="feed-removal"]')).not.toBeNull();

  day = '2026-09-16';
  params.next({});
  await settle(f);
  await settle(f);
  expect(f.componentInstance.originalId).toBe('feed-2026-09-16');
  expect(f.nativeElement.querySelector('[data-role="feed-removal"]')).toBeNull();
});

/** The day screen on a route that really changes day, with a small farm behind it. */
async function dayScreen(start: string, saved: Record<string, unknown> = {}) {
  let current = start;
  const params = new BehaviorSubject({});
  const write = vi.fn();
  const lists: Record<string, unknown[]> = {
    items: [{ ...blankFeed(), id: 'berseem', label: 'Berseem', category: 'fresh_fodder' },
      { ...blankFeed(), id: 'khal', label: 'Khal', category: 'concentrate' }],
    crops: [{ ...blankFeed(), id: 'crop', label: 'Berseem 2026-27', status: 'cutting' }],
    purchases: [{ ...blankFeed(), id: 'early', item_id: 'khal', on: '2026-09-08' },
      { ...blankFeed(), id: 'late', item_id: 'khal', on: '2026-09-20' },
      { ...blankFeed(), id: 'month', item_id: 'khal', on: '2026-09-01', on_precision: 'month' }],
  };
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([]),
    { provide: ActivatedRoute, useValue: { paramMap: params, snapshot: { paramMap: { get: () => current } } } },
    { provide: RegistryApi, useValue: { feedWrite: write, feedGet: async (path: string) =>
      path.startsWith('daily/on/') ? (saved[path.slice('daily/on/'.length)] ?? null)
        : path === 'daily' ? Object.values(saved)
        : path.startsWith('recipients') ? { herd: [{ id: 'BD-0001', name: 'Kali' }], milking: [] } : lists[path] } },
  ] });
  TestBed.inject(Session).set('direct_entry', 'farmer');
  const allow = { value: true };
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async (to) => {
    if (!allow.value) return false;
    current = String(to[1]); params.next({}); return true;
  });
  const f = TestBed.createComponent(FeedDailyScreen);
  document.body.append(f.nativeElement);
  await settle(f); await settle(f);
  const box = () => f.nativeElement.querySelector('input[name="on"]') as HTMLInputElement;
  const change = (value: string) => { box().value = value; box().dispatchEvent(new Event('input', { bubbles: true })); box().dispatchEvent(new Event('change', { bubbles: true })); };
  const key = (k: string) => box().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  const rest = async () => { await settle(f); await settle(f); await settle(f); };
  return { f, c: f.componentInstance, box, change, key, rest, navigate, allow, write,
    heading: () => f.nativeElement.querySelector('h2').textContent as string };
}

describe('the Day box on a feeding day', () => {
  afterEach(() => document.body.replaceChildren());

  it('shows the day the page moved to, on every change', async () => {
    const s = await dayScreen(on);
    for (const [next, words] of [['2026-09-11', '11 Sep'], ['2026-09-14', '14 Sep']]) {
      s.change(next); await s.rest();
      expect(s.heading()).toContain(words);
      expect(s.box().value).toBe(next);
    }
  });
  it('waits for the whole date when it is typed, then goes once', async () => {
    const s = await dayScreen(on);
    s.key('1'); s.change('2026-09-01');
    s.key('7'); s.change('2026-09-17');
    expect(s.navigate).not.toHaveBeenCalled();
    s.key('Enter'); await s.rest();
    expect(s.navigate).toHaveBeenCalledTimes(1);
    expect(s.heading()).toContain('17 Sep');
    s.box().dispatchEvent(new Event('blur')); await s.rest();
    expect(s.navigate).toHaveBeenCalledTimes(1);
  });
  it('a typed date also goes when the box is left', async () => {
    const s = await dayScreen(on);
    s.key('7'); s.change('2026-09-07');
    s.box().dispatchEvent(new Event('blur')); await s.rest();
    expect(s.heading()).toContain('7 Sep');
  });
  it('a day picked from the calendar after typing goes at once', async () => {
    const s = await dayScreen(on);
    s.key('1'); s.change('2026-09-01');
    s.box().dispatchEvent(new Event('pointerdown', { bubbles: true }));
    s.change('2026-09-12'); await s.rest();
    expect(s.heading()).toContain('12 Sep');
  });
  it('leaves a click on the box to the browser, which puts the caret in it', async () => {
    const s = await dayScreen(on);
    const down = new Event('pointerdown', { bubbles: true, cancelable: true });
    s.box().dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);
  });
  it('an emptied box goes nowhere and shows the open day again', async () => {
    const s = await dayScreen(on);
    s.key('Delete'); s.change('');
    s.box().dispatchEvent(new Event('blur')); await s.rest();
    expect(s.navigate).not.toHaveBeenCalled();
    expect(s.box().value).toBe(on);
  });
  it('a day that has not come yet is refused in words', async () => {
    const s = await dayScreen(on);
    s.change('2099-01-05'); await s.rest();
    expect(s.navigate).not.toHaveBeenCalled();
    expect(s.box().value).toBe(on);
    expect(s.f.nativeElement.textContent).toContain('5 Jan 2099 has not come yet');
    s.change('2026-09-11'); await s.rest();
    expect(s.f.nativeElement.textContent).not.toContain('has not come yet');
  });
  it('shows the open day again when unsaved work keeps the page', async () => {
    const s = await dayScreen(on);
    s.allow.value = false;
    s.change('2026-09-12'); await s.rest();
    expect(s.box().value).toBe(on);
    expect(s.heading()).toContain('10 Sep');
  });
});

describe('checking a feeding day before it is saved', () => {
  afterEach(() => document.body.replaceChildren());
  const line = (over: object = {}) => ({ item_id: 'berseem', quantity: null, unit: null, preparation: 'unknown',
    recipients: 'unspecified', animal_ids: [], recipients_confirmed: false, sources: [{ kind: 'crop', ref_id: 'crop' }],
    purpose: null, notes: null, ...over });
  const answered = { fresh_status: 'given', additional_status: 'none', assessment: 'enough' };
  const review = async (draft: object) => {
    const s = await dayScreen(on);
    Object.assign(s.c.draft, draft);
    s.f.componentRef.injector.get(ChangeDetectorRef).markForCheck();
    await s.rest();
    (s.f.nativeElement.querySelector('button[type=submit]') as HTMLButtonElement).click();
    await s.rest();
    const at = document.activeElement as HTMLInputElement;
    return { ...s, at, said: (document.getElementById(at.getAttribute('aria-describedby') ?? '')?.textContent ?? '').trim() };
  };

  it.each([
    ['fresh fodder unanswered', { notes: 'Rain all day' }, 'fresh_status', 'Say whether fresh fodder was given'],
    ['supply unanswered', { ...answered, assessment: '', lines: [line()] }, 'assessment', 'Say whether there was enough'],
    ['supply not applicable though given', { ...answered, assessment: 'not_applicable', lines: [line()] }, 'assessment', 'say whether there was enough'],
    ['supply answered though none given', { ...answered, fresh_status: 'none', additional_status: 'unknown' }, 'assessment', 'choose Not applicable'],
    ['supply answered though unknown', { ...answered, fresh_status: 'unknown', additional_status: 'unknown' }, 'assessment', 'choose Unknown'],
    ['additional feed unanswered', { ...answered, additional_status: '', lines: [line()] }, 'additional_status', 'Say whether additional feed was given'],
    ['given without a line', { ...answered }, 'fresh_status', 'no fresh fodder is listed'],
    ['a line against the answer', { ...answered, additional_status: 'none', lines: [line(), line({ item_id: 'khal', sources: [{ kind: 'purchased', ref_id: null }] })] }, 'additional_status', 'Khal is listed'],
    ['no item', { ...answered, lines: [line(), line({ item_id: '' })] }, 'item1', 'Choose the feed item'],
    ['no source', { ...answered, lines: [line({ sources: [] })] }, 'source0', 'Choose where it came from'],
    ['no unit', { ...answered, lines: [line({ quantity: 5 })] }, 'unit0', 'Enter the unit'],
    ['a quantity below zero', { ...answered, lines: [line({ quantity: -5, unit: 'kg' })] }, 'quantity0', 'above zero'],
    ['no animal chosen', { ...answered, lines: [line({ recipients: 'selected' })] }, 'recipients0', 'Choose at least one animal'],
    ['nobody in the group', { ...answered, lines: [line({ recipients: 'milking' })] }, 'recipients0', 'No animal was in this group'],
  ])('%s: goes to the field and says what it needs', async (_name, draft, field, words) => {
    const s = await review(draft);
    expect(s.c.review).toBe(false);
    expect(s.at.name).toBe(field);
    expect(s.at.getAttribute('aria-invalid')).toBe('true');
    expect(s.said).toContain(words);
  });
  it('opens a folded line to show the field it needs', async () => {
    const s = await review({ ...answered, lines: [line({ id: 'saved-line', sources: [] })] });
    expect((s.f.nativeElement.querySelector('[data-role="feeding-line"]') as HTMLDetailsElement).open).toBe(true);
  });
  it('takes the message away once the answer changes', async () => {
    const s = await review({ notes: 'Rain all day' });
    expect(s.at.name).toBe('fresh_status');
    s.at.value = 'none';
    s.at.dispatchEvent(new Event('input', { bubbles: true })); s.at.dispatchEvent(new Event('change', { bubbles: true }));
    await s.rest();
    expect(s.f.nativeElement.textContent).not.toContain('Say whether fresh fodder was given');
    expect(s.f.nativeElement.querySelector('[aria-invalid="true"]')).toBeNull();
  });
  it('a complete day still reaches the check', async () => {
    const s = await review({ ...answered, lines: [line()] });
    expect(s.c.review).toBe(true);
    expect(s.write).not.toHaveBeenCalled();
  });
  it('offers only deliveries that had arrived by that day, dated in words', async () => {
    const s = await dayScreen(on);
    s.c.draft.lines.push(line({ item_id: 'khal', sources: [] }) as never);
    s.f.componentRef.injector.get(ChangeDetectorRef).markForCheck(); await s.rest();
    const shown = s.f.nativeElement.querySelector('[data-role="feeding-line"]').textContent as string;
    expect(shown).toContain('Purchase 8 Sep');
    expect(shown).not.toContain('20 Sep');
    expect(shown).not.toContain('2026-09-08');
  });
  describe('who was fed', () => {
    const herd = [{ id: 'BD-0001', name: 'Kali' }, { id: 'BD-0002', name: 'Moti' }, { id: 'BD-0003', name: null }];
    const open = async (lines: object[], saved: Record<string, unknown> = {}) => {
      const s = await dayScreen(on, saved);
      s.c.suggestions.set({ herd, milking: [herd[1]] });
      Object.assign(s.c.draft, { ...answered, lines });
      s.f.componentRef.injector.get(ChangeDetectorRef).markForCheck(); await s.rest();
      const el = s.f.nativeElement as HTMLElement;
      const group = () => el.querySelector('[data-role="given-to"]') as HTMLElement;
      const words = (x: Element | null) => (x?.textContent ?? '').replace(/\s+/g, ' ').trim();
      const choice = (label: string) => [...group().querySelectorAll('label')].find((l) => words(l).startsWith(label))!;
      const pick = async (label: string) => { choice(label).querySelector('input')!.click(); await s.rest(); };
      const submit = async () => { (el.querySelector('button[type=submit]') as HTMLButtonElement).click(); await s.rest(); };
      return { ...s, el, group, words, choice, pick, submit };
    };
    it('is asked right after the feed, with how many animals each group has', async () => {
      const s = await open([line()]);
      expect([...s.group().querySelectorAll('label')].slice(0, 4).map(s.words)).toEqual(['Milking animals · 1', 'Whole herd · 3', 'Chosen animals', 'Not known']);
      const order = [...s.el.querySelectorAll('[data-role="feeding-line"] :is(select, fieldset)')];
      expect(order.indexOf(s.group())).toBe(1);
    });
    it('a new line has no answer chosen, and leaving it is saved as not known', async () => {
      const s = await open([]);
      s.c.addLine(); s.f.componentRef.injector.get(ChangeDetectorRef).markForCheck(); await s.rest();
      expect(s.group().querySelectorAll('input:checked').length).toBe(0);
      Object.assign(s.c.draft.lines[0], { item_id: 'berseem', sources: [{ kind: 'unknown', ref_id: null }] });
      await s.submit();
      expect(s.c.review).toBe(true);
      expect(s.c.draft.lines[0].recipients).toBe('unspecified');
      expect(s.words(s.el.querySelector('[data-role="review-given-to"]'))).toBe('Given to: not known');
      expect(s.words(s.el.querySelector('button[type=submit]'))).toBe('Save feeding summary');
    });
    it('names the group, and confirms every line at once by saving', async () => {
      const s = await open([line(), line({ item_id: 'khal', sources: [{ kind: 'purchased', ref_id: null }] })]);
      s.c.draft.additional_status = 'given';
      await s.pick('Milking animals');
      expect(s.c.draft.lines[0].animal_ids).toEqual(['BD-0002']);
      expect(s.words(s.group())).toContain('BD-0002 Moti');
      expect(s.el.querySelector('input[name="confirmed0"]')).toBeNull();
      await s.submit();
      expect([...s.el.querySelectorAll('[data-role="review-given-to"]')].map(s.words)).toEqual(['Given to: milking animals (1): BD-0002 Moti', 'Given to: not known']);
      expect(s.words(s.el.querySelector('button[type=submit]'))).toBe('Save: these animals were fed');
      s.write.mockResolvedValue({ ...s.c.draft, id: 'd', revision: 1 });
      await s.submit();
      expect(s.write.mock.calls[0][1].lines.map((l: any) => [l.recipients, l.animal_ids, l.recipients_confirmed]))
        .toEqual([['milking', ['BD-0002'], true], ['unspecified', [], true]]);
    });
    it('lists the milking animals first when animals are chosen one by one', async () => {
      const s = await open([line()]);
      await s.pick('Chosen animals');
      const boxes = () => [...s.group().querySelectorAll('input[type=checkbox]')] as HTMLInputElement[];
      expect(boxes().map((b) => s.words(b.closest('label')))).toEqual(['BD-0002 Moti', 'BD-0001 Kali', 'BD-0003']);
      boxes()[1].click(); await s.rest();
      expect(s.c.draft.lines[0].animal_ids).toEqual(['BD-0001']);
      // Under the answer they belong to, not after the last one.
      expect(s.choice('Chosen animals').nextElementSibling!.contains(boxes()[0])).toBe(true);
      await s.pick('Whole herd');
      expect(s.words(s.choice('Whole herd').nextElementSibling)).toBe('BD-0001 Kali, BD-0002 Moti, BD-0003');
    });
    it('keeps the animals saved that day, and offers the new list only when the records differ', async () => {
      const same = await open([line({ id: 'l', recipients: 'milking', animal_ids: ['BD-0002'] })]);
      expect(same.group().querySelector('[data-role="use-group"]')).toBeNull();
      TestBed.resetTestingModule(); document.body.replaceChildren();
      const s = await open([line({ id: 'l', recipients: 'milking', animal_ids: ['BD-0001', 'BD-0002'] })]);
      expect(s.c.draft.lines[0].animal_ids).toEqual(['BD-0001', 'BD-0002']);
      (s.group().querySelector('[data-role="use-group"]') as HTMLButtonElement).click(); await s.rest();
      expect(s.c.draft.lines[0].animal_ids).toEqual(['BD-0002']);
    });
    it('an animal chosen then that is no longer in the herd list can still be taken off', async () => {
      const s = await open([line({ id: 'l', recipients: 'selected', animal_ids: ['BD-0009', 'BD-0001'] })]);
      const gone = [...s.group().querySelectorAll('label')].find((l) => s.words(l) === 'BD-0009')!.querySelector('input')!;
      expect(gone.checked).toBe(true);
      gone.click(); await s.rest();
      expect(s.c.draft.lines[0].animal_ids).toEqual(['BD-0001']);
    });
  });
  describe('sources set aside on a line', () => {
    const many = ['2026-09-02', '2026-09-04', '2026-09-06'].map((day) => ({ ...blankFeed(), id: day, item_id: 'khal', on: day }));
    const khal = async (sources: object[] = []) => {
      const s = await dayScreen(on);
      s.c.purchases.update((p) => [...p, ...many]);
      s.c.draft.lines.push(line({ item_id: 'khal', sources }) as never);
      s.f.componentRef.injector.get(ChangeDetectorRef).markForCheck(); await s.rest();
      const row = () => s.f.nativeElement.querySelector('[data-role="feeding-line"]') as HTMLElement;
      const more = () => row().querySelector('[data-role="more-sources"]') as HTMLButtonElement | null;
      const box = (words: string) => [...row().querySelectorAll('label')].find((l) => l.textContent!.includes(words))?.querySelector('input') as HTMLInputElement | undefined;
      return { ...s, row, more, box };
    };
    it('shows the newest deliveries, and the earlier ones when asked', async () => {
      const s = await khal();
      expect([!!s.box('Purchase 8 Sep'), !!s.box('Purchase 6 Sep'), !!s.box('Purchase 4 Sep')]).toEqual([true, true, false]);
      expect(s.more()!.textContent!.trim()).toBe('Show 3 earlier deliveries');
      expect(s.more()!.getAttribute('aria-expanded')).toBe('false');
      s.more()!.click(); await s.rest();
      expect([!!s.box('Purchase 4 Sep'), !!s.box('Purchase 2 Sep'), !!s.box('Purchase Sep 2026')]).toEqual([true, true, true]);
      expect(s.more()!.textContent!.trim()).toBe('Show fewer sources');
      expect(s.more()!.getAttribute('aria-expanded')).toBe('true');
    });
    it('a source taken off by mistake stays there to be put back', async () => {
      const s = await khal([{ kind: 'purchase', ref_id: '2026-09-02' }]);
      expect(s.box('Purchase 2 Sep')!.checked).toBe(true);
      s.box('Purchase 2 Sep')!.click(); await s.rest();
      expect(s.c.draft.lines[0].sources).toEqual([]);
      expect(s.box('Purchase 2 Sep')!.checked).toBe(false);
    });
    it('another feed on the line starts with the short list again', async () => {
      const s = await khal();
      s.more()!.click(); await s.rest();
      const item = s.row().querySelector('select[name="item0"]') as HTMLSelectElement;
      for (const id of ['berseem', 'khal']) {
        item.value = [...item.options].find((o) => o.value.endsWith(id))!.value;
        item.dispatchEvent(new Event('change', { bubbles: true })); await s.rest();
      }
      expect(s.c.draft.lines[0].item_id).toBe('khal');
      expect(s.more()!.getAttribute('aria-expanded')).toBe('false');
    });
    it('sets another feed\'s crop aside, and needs no button when nothing is', async () => {
      const s = await dayScreen(on);
      s.c.draft.lines.push(line({ sources: [] }) as never);
      s.f.componentRef.injector.get(ChangeDetectorRef).markForCheck(); await s.rest();
      const row = () => s.f.nativeElement.querySelector('[data-role="feeding-line"]') as HTMLElement;
      expect(row().querySelector('[data-role="more-sources"]')).toBeNull();
      s.c.items.update((i) => [...i, { ...blankFeed(), id: 'cane', label: 'Sugarcane', category: 'fresh_fodder' }]);
      s.c.crops.update((c) => [...c, { ...blankFeed(), id: 'cane-crop', label: 'Sugarcane 2026-27', status: 'cutting' }]);
      await s.rest();
      expect(row().querySelector('fieldset:not([data-role="given-to"])')!.textContent).toContain('Berseem 2026-27');
      expect(row().querySelector('fieldset:not([data-role="given-to"])')!.textContent).not.toContain('Sugarcane 2026-27');
      expect(row().querySelector('[data-role="more-sources"]')!.textContent!.trim()).toBe('Show 1 other crop');
    });
  });
  it('looking at a saved day does not warn that it cannot be saved', async () => {
    const day = { ...blankFeed(), id: 'd', on, revision: 1, recorded_by: 'a', source_form: 'recall', ...answered, lines: [line({ id: 'l' })] };
    const s = await dayScreen(on, { [on]: day });
    TestBed.inject(Session).clear();
    await s.rest();
    expect(s.f.nativeElement.textContent).not.toContain('cannot be saved yet');
    // Removing it does need a recorder, so there it is asked for.
    vi.spyOn(TestBed.inject(DraftRegistry), 'confirm').mockResolvedValue(true);
    await s.c.confirmRemoval();
    s.f.componentRef.injector.get(ChangeDetectorRef).markForCheck(); await s.rest();
    expect(s.f.nativeElement.querySelector('app-session-required')).not.toBeNull();
  });
});

describe('errors in the feed forms', () => {
  afterEach(() => document.body.replaceChildren());
  const form = async (entity: string, draft: object = {}, boxes: object = {}) => {
    const write = vi.fn().mockResolvedValue({ ...blankFeed(), id: 'saved', revision: 1 });
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([]),
      { provide: RegistryApi, useValue: { feedWrite: write } }] });
    TestBed.inject(Session).set('direct_entry', 'farmer');
    const f = TestBed.createComponent(FeedEditor);
    document.body.append(f.nativeElement);
    f.componentRef.setInput('entity', entity);
    await settle(f);
    Object.assign(f.componentInstance.draft, draft);
    Object.assign(f.componentInstance, boxes);
    f.componentRef.injector.get(ChangeDetectorRef).markForCheck();
    await settle(f); await settle(f);
    const save = async () => { await f.componentInstance.save(); await settle(f); await settle(f); return document.activeElement as HTMLInputElement; };
    return { f, write, save };
  };

  it.each([
    ['expenses', 'amount_minor', 'amount', {}],
    ['sale_payments', 'amount_minor', 'amount', {}],
    ['sales', 'rate_minor', 'kanalRate', {}],
    ['purchases', 'goods_minor', 'goods', { pricing: 'total' }],
    ['purchases', 'basis_price_minor', 'rate', { pricing: 'rate' }],
    ['purchases', 'transport_minor', 'transport', {}],
    ['purchases', 'other_minor', 'other', {}],
  ])('%s: a refusal of %s lands on the box it is about', async (entity, refused, box, draft) => {
    const s = await form(entity, draft);
    s.write.mockRejectedValue(new ApiError({ error: 'invalid_payload', field: refused, message: 'Enter the amount.' }, true));
    const at = await s.save();
    expect(at.name).toBe(box);
    expect(document.getElementById(at.getAttribute('aria-describedby')!)!.textContent).toContain('Enter the amount.');
  });
  it('a wrong amount is named and pointed at', async () => {
    const s = await form('purchases', {}, { transport: -5 });
    const at = await s.save();
    expect(at.name).toBe('transport');
    expect(s.f.nativeElement.textContent).toContain('Transport must be zero or more, with at most two decimals.');
    expect(s.write).not.toHaveBeenCalled();
  });
  it('an amount in a box that is no longer shown neither blocks the save nor goes with it', async () => {
    const s = await form('purchases', { pricing: 'unknown' }, { goods: -5, rate: 1.234 });
    await s.save();
    expect(s.write).toHaveBeenCalledTimes(1);
    expect(s.write.mock.calls[0][1]).toMatchObject({ goods_minor: null, basis_price_minor: null });
  });
  it('says how the entry is recorded in words', async () => {
    const s = await form('items');
    expect(s.f.nativeElement.textContent).toContain('Direct entry');
    expect(s.f.nativeElement.textContent).not.toContain('direct_entry');
  });
});

it('a month-only purchase is offered as a source, and named, by its month', async () => {
  const s = await dayScreen(on);
  s.c.addLine(); s.c.draft.lines[0].item_id = 'khal';
  s.f.componentRef.injector.get(ChangeDetectorRef).markForCheck(); await s.rest();
  expect(s.f.nativeElement.textContent).toContain('Purchase Sep 2026 · ');
  s.c.toggleSource(s.c.draft.lines[0], 'purchase', 'month');
  expect(s.c.sourceNames(s.c.draft.lines[0])).toBe('Purchase of Sep 2026');
  document.body.replaceChildren();
});

describe('someone else saved first', () => {
  it('shows what they changed in words', async () => {
    const day = { ...blankFeed(), id: 'd', on, revision: 1, recorded_by: 'a', source_form: 'recall', fresh_status: 'unknown', additional_status: 'none', assessment: 'unknown' };
    const saved: Record<string, unknown> = { [on]: day };
    const s = await dayScreen(on, saved);
    saved[on] = { ...day, revision: 2, fresh_status: 'none', assessment: 'not_applicable' };
    await s.c.loadLatest(); await s.rest();
    const text = (s.f.nativeElement.textContent as string).replace(/\s+/g, ' ');
    expect(text).toContain('Fresh fodder: Unknown');
    expect(text).toContain('Not applicable');
    expect(text).not.toMatch(/fresh_status|not_applicable|[{}]/);
  });
});

describe('starting a day from another one', () => {
  afterEach(() => document.body.replaceChildren());
  const fed = (item_id: string, over: object = {}) => ({ id: 'saved-' + item_id, item_id, quantity: null, unit: null, preparation: 'unknown',
    recipients: 'unspecified', animal_ids: [], recipients_confirmed: false, sources: [{ kind: 'crop', ref_id: 'crop' }], purpose: null, notes: null, ...over });
  const khal = (over: object = {}) => fed('khal', { quantity: 5, unit: 'kg', sources: [{ kind: 'purchased', ref_id: null }], ...over });
  const saved = (day: string, over: object = {}) => ({ ...blankFeed(), id: 'd' + day, on: day, revision: 2, recorded_by: 'a', source_form: 'recall',
    fresh_status: 'given', additional_status: 'given', assessment: 'enough', notes: 'Rain', lines: [fed('berseem'), khal()], ...over });
  const screen = async (days: { on: string }[]) => {
    const s = await dayScreen(on, Object.fromEntries(days.map((d) => [d.on, d])));
    await s.rest();
    const el = s.f.nativeElement as HTMLElement;
    const typed = async (notes: string) => { s.c.draft.notes = notes; s.f.componentRef.injector.get(ChangeDetectorRef).markForCheck(); await s.rest(); };
    const pick = async (day: string) => {
      const x = el.querySelector('select[name="copyFrom"]') as HTMLSelectElement;
      x.value = day; x.dispatchEvent(new Event('change', { bubbles: true })); await s.rest();
    };
    const copy = async () => { (el.querySelector('[data-role="copy-day-go"]') as HTMLButtonElement).click(); await s.rest(); };
    return { ...s, el, typed, pick, copy, tool: () => el.querySelector('[data-role="copy-day"]') };
  };

  it('fills the day from the nearest earlier one, saves nothing, and asks about supply', async () => {
    const s = await screen([saved('2026-09-05'), saved('2026-09-09')]);
    await s.copy();
    expect(s.c.draft).toMatchObject({ id: '', revision: 0, on, fresh_status: 'given', additional_status: 'given', assessment: '', notes: null });
    expect(s.c.draft.lines.map((l) => [l.id, l.item_id])).toEqual([[undefined, 'berseem'], [undefined, 'khal']]);
    expect(s.write).not.toHaveBeenCalled();
    expect(s.c.review).toBe(false);
    expect((document.activeElement as HTMLSelectElement).name).toBe('assessment');
    expect(s.el.textContent).toContain('Copied from 9 Sep: 2 feed lines. Nothing is saved yet.');
    expect(s.el.textContent).toContain('Now say whether there was enough fodder, check the quantities and change anything that was different.');
  });
  it('folds the copied lines, so the day can be read at a glance', async () => {
    const s = await screen([saved('2026-09-09')]);
    await s.copy();
    expect([...s.el.querySelectorAll<HTMLDetailsElement>('[data-role="feeding-line"]')].map((d) => d.open)).toEqual([false, false]);
  });
  it('is ready to check after one answer, and saves as a new day', async () => {
    const s = await screen([saved('2026-09-09')]);
    await s.copy();
    s.c.draft.assessment = 'enough';
    s.c.reviewDraft();
    expect(s.c.review).toBe(true);
    s.write.mockResolvedValue(saved(on));
    await s.c.save();
    expect(s.write.mock.calls[0][0]).toBe('daily');
    expect(s.write.mock.calls[0][1]).toMatchObject({ on, revision: 0 });
  });
  it('lets another day be chosen instead, until something is changed by hand', async () => {
    const s = await screen([saved('2026-09-09'), saved('2026-09-05', { additional_status: 'none', lines: [fed('berseem')] })]);
    await s.copy();
    await s.pick('2026-09-05'); await s.copy();
    expect(s.c.draft.lines.length).toBe(1);
    await s.typed('Typed by hand');
    expect(s.tool()).toBeNull();
  });
  it('is not offered over typed work', async () => {
    const s = await screen([saved('2026-09-09')]);
    expect(s.tool()).not.toBeNull();
    await s.typed('Typed');
    expect(s.tool()).toBeNull();
  });
  it('is not offered on a recorded day', async () => {
    expect((await screen([saved(on), saved('2026-09-09')])).tool()).toBeNull();
  });
  it('is not offered with nothing to copy', async () => {
    expect((await screen([])).tool()).toBeNull();
  });
  it('says which source could not come along', async () => {
    const s = await screen([saved('2026-09-21', { lines: [fed('berseem'), khal({ sources: [{ kind: 'purchase', ref_id: 'late' }] })] })]);
    await s.copy();
    expect(s.c.draft.lines[1].sources).toEqual([]);
    expect(s.el.textContent).toContain('Choose the source again for Khal');
  });
  it('says which animals joined or left a copied group', async () => {
    const s = await screen([saved('2026-09-09', { lines: [fed('berseem', { recipients: 'herd', animal_ids: ['BD-0009'] }), khal({ recipients: 'herd', animal_ids: ['BD-0009'] })] })]);
    await s.copy();
    expect(s.c.draft.lines[0].animal_ids).toEqual(['BD-0001']);
    expect(s.el.textContent).toContain('Who was fed is different on this day for Berseem and Khal: BD-0001 Kali joined, BD-0009 left.');
  });
  it('a day that cannot list the others still opens', async () => {
    const s = await screen([]);
    vi.spyOn(TestBed.inject(RegistryApi), 'feedGet').mockImplementation(async (path: string) => {
      if (path === 'daily') throw new Error('no list');
      return (path.startsWith('daily/on/') ? null : path.startsWith('recipients') ? { herd: [], milking: [] } : []) as never;
    });
    await s.c.load(); await s.rest();
    expect(s.c.loaded()).toBe(true);
    expect(s.c.loadError()).toBe('');
  });
});

describe('a purchase whose day is forgotten', () => {
  afterEach(() => document.body.replaceChildren());
  const form = async (record: object | null = null) => {
    const write = vi.fn().mockResolvedValue({ ...blankFeed(), id: 'saved', revision: 1 });
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([]),
      { provide: RegistryApi, useValue: { feedWrite: write } }] });
    TestBed.inject(Session).set('direct_entry', 'farmer');
    const f = TestBed.createComponent(FeedEditor);
    document.body.append(f.nativeElement);
    f.componentRef.setInput('entity', 'purchases');
    if (record) f.componentRef.setInput('record', record);
    await settle(f); await settle(f);
    const box = () => f.nativeElement.querySelector('[data-role="date-text"]') as HTMLInputElement;
    const type = async (v: string) => { box().value = v; box().dispatchEvent(new Event('input', { bubbles: true })); await settle(f); };
    const save = async () => { await f.componentInstance.save(); await settle(f); await settle(f); };
    return { f, c: f.componentInstance, write, box, type, save };
  };
  it('is saved by its month', async () => {
    const s = await form();
    await s.type('Nov 2026'); await s.save();
    expect(s.write.mock.calls[0][1]).toMatchObject({ on: '2026-11-01', on_precision: 'month' });
  });
  it('an exact day is saved as a day', async () => {
    const s = await form();
    await s.type('14 Nov 2026'); await s.save();
    expect(s.write.mock.calls[0][1]).toMatchObject({ on: '2026-11-14', on_precision: null });
  });
  it('a bare year is not sent, and the date box is where the reader lands', async () => {
    const s = await form();
    await s.type('2026'); await s.save();
    expect(s.write).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(s.box());
  });
  it('a refusal of the date lands on the date box', async () => {
    const s = await form();
    s.write.mockRejectedValue(new ApiError({ error: 'invalid_payload', field: 'on', message: 'Enter the delivery date.' }, true));
    await s.save();
    expect(document.activeElement).toBe(s.box());
    expect(document.getElementById(s.box().getAttribute('aria-describedby')!)!.textContent).toContain('Enter the delivery date.');
  });
  it.each([
    [{ on: '2026-11-01', on_precision: 'month' }, 'Nov 2026'],
    [{ on: '2026-11-01' }, '1 Nov 2026'],
  ])('opening a saved one shows what is known and changes nothing', async (date, shown) => {
    const s = await form({ id: 'p', revision: 1, item_id: 'khal', pricing: 'unknown', transport_minor: 0, other_minor: 0, ...date });
    expect(s.box().value).toBe(shown);
    expect(s.c.writer.meaningful()).toBe(false);
  });
  it('a new form starts with nothing to lose', async () => {
    expect((await form()).c.writer.meaningful()).toBe(false);
  });
});
