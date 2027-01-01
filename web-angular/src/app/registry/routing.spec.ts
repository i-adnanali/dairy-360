import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { routes } from '../app.routes';
import { TodayBoard } from "./today-board/today-board";
import { MilkingRosterScreen } from "./milking-roster/milking-roster";
import { RegistryApi } from './api';
import { Session } from './session';
import type { DayBoard, FreeMilkDay, MilkingRoster } from './types';

// ---------------------------------------------------------------------------
// The route table
// ---------------------------------------------------------------------------

describe('routes', () => {
  it('puts every literal BEFORE its parameterised sibling', () => {
    // `animals/new` after `animals/:id` makes the add form unreachable, and the
    // failure is silent: the router happily renders the detail screen for an
    // animal called "new". This is a table, so it is checkable rather than
    // something to remember.
    const children = routes[0].children!;
    const paths = children.map((r) => r.path);
    expect(paths.indexOf('animals/new')).toBeLessThan(paths.indexOf('animals/:id'));
    expect(paths.indexOf('animals/calvings/new')).toBeLessThan(paths.indexOf('animals/:id'));
    expect(paths.indexOf('milk/buyers')).toBeLessThan(paths.indexOf('milk/buyers/:id'));
    expect(paths.indexOf('labour/people')).toBeLessThan(paths.indexOf('labour/people/:id'));
  });

  it('groups by SUBJECT, not by the nav’s record/review split', () => {
    // A URL names a thing; the nav says what you are doing. /record/milking
    // would put one subject in two places and mean nothing to whoever received
    // the link.
    const paths = routes[0].children!.map((r) => r.path);
    expect(paths).not.toContain('record');
    expect(paths).not.toContain('review');
    for (const p of ['milk/milking', 'milk/dispatch', 'milk/dispatch/session', 'milk/buyers']) expect(paths).toContain(p);
    for (const p of ['labour/payroll', 'labour/people']) expect(paths).toContain(p);
    for (const p of ['animals', 'animals/new', 'animals/:id']) expect(paths).toContain(p);
    // /check verifies all three axes, so it belongs to none of them.
    expect(paths).toContain('check');
  });

  it('keeps an unknown address in the guarded shell with a recovery component', () => {
    const fallback = routes[0].children!.find(r => r.path === '**')!;
    expect(fallback.loadComponent).toBeDefined();
    expect(fallback.redirectTo).toBeUndefined();
    expect(fallback.canDeactivate?.length).toBeGreaterThan(0);
  });

  it('lands on the day board, not on a subsystem', () => {
    const root = routes[0].children!.find((r) => r.path === '');
    expect(root!.redirectTo).toBeUndefined();
    expect(root!.loadComponent).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Screen state in the URL
// ---------------------------------------------------------------------------

const ROSTER: MilkingRoster = {
  occurred_on: '2026-08-14',
  session: 'evening',
  previous_session: { occurred_on: '2026-08-13', session: 'evening' },
  rows: [],
  saved: 0,
};

class RosterApi {
  asked: { on: string; session: string }[] = [];
  identifierValues() {
    return Promise.resolve({ observed_by: [], acquired_from: [], sire_ref: [] });
  }
  /**
   * Needed because RouterTestingHarness mounts the WHOLE shell, and SessionBar
   * probes the target on construction. The component-level specs never see
   * this: they create one component with no shell around it.
   */
  storage() {
    return Promise.resolve({
      info: { storage: ':memory:', memory: true },
      reachable: true,
    });
  }
  milkingRoster(on: string, session: string): Promise<MilkingRoster> {
    this.asked.push({ on, session });
    return Promise.resolve({ ...ROSTER, occurred_on: on, session: session as 'morning' });
  }
}

async function harnessWith(api: unknown, url: string) {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideRouter(routes, withComponentInputBinding()),
      { provide: RegistryApi, useValue: api },
    ],
  });
  TestBed.inject(Session).set('direct_entry', 'adnan');
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  await harness.fixture.whenStable();
  harness.detectChanges();
  return harness;
}

describe('URL-backed screen state', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('opens the roster the URL asks for, not today', async () => {
    // This is the whole point: before this, /milking always opened on today and
    // the guessed session, so yesterday evening was unlinkable.
    const api = new RosterApi();
    await harnessWith(api, '/milk/milking?on=2026-08-14&session=evening');
    expect(api.asked.at(-1)).toEqual({ on: '2026-08-14', session: 'evening' });
  });

  it('IGNORES a session the URL made up, rather than asking the server for it', async () => {
    // `?session=lunch` is a URL somebody can type. Passing it through would
    // produce a server refusal on a screen with no field to attach it to.
    const api = new RosterApi();
    await harnessWith(api, '/milk/milking?session=lunch');
    expect(['morning', 'evening']).toContain(api.asked.at(-1)!.session);
  });

  it('writes the date back to the URL when the control changes', async () => {
    const api = new RosterApi();
    const harness = await harnessWith(api, '/milk/milking');
    const el = harness.fixture.nativeElement as HTMLElement;
    const input = el.querySelector<HTMLInputElement>('[data-role="on"]')!;
    input.value = '2026-08-14';
    input.dispatchEvent(new Event('change'));
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(TestBed.inject(Router).url).toContain('on=2026-08-14');
    expect(api.asked.at(-1)!.on).toBe('2026-08-14');
  });

  it('leaves a bare URL bare, so a bookmark keeps meaning “now”', async () => {
    // Stamping today's date in on load would freeze every bookmark on the day
    // it was made.
    const api = new RosterApi();
    await harnessWith(api, '/milk/milking');
    expect(TestBed.inject(Router).url).toBe('/milk/milking');
  });
});

// ---------------------------------------------------------------------------
// The day board
// ---------------------------------------------------------------------------

const BOARD: DayBoard = {
  on: '2026-09-07',
  milking: [
    { session: 'morning', expected: 3, recorded: 3, complete: true },
    { session: 'evening', expected: 3, recorded: 0, complete: false },
  ],
  dispatch: [
    { session: 'morning', expected: 2, recorded: 2, complete: true },
    { session: 'evening', expected: 2, recorded: 0, complete: false },
  ],
  earlier: { from_on: '2026-08-08', dispatch: [], dispatch_total: 0, milking: [], milking_total: 0 },
  payroll: { from_on: '2026-09-01', to_on: '2026-09-30', outstanding: 2, permanent: 2 },
  payroll_previous: { from_on: '2026-08-01', to_on: '2026-08-31', outstanding: 2, permanent: 2 },
  breeding: { on: '2026-09-07', tasks: [], overdue: 0, due: 0, cases: [] },
};

class BoardApi {
  board: DayBoard = structuredClone(BOARD);
  today(): Promise<DayBoard> {
    return Promise.resolve(structuredClone(this.board));
  }
  animals: unknown[] = [{ id: 'BD-0001', name: 'Noori', status: 'lactating', sex: 'female' }];
  herd(): Promise<unknown[]> {
    return Promise.resolve(this.animals);
  }
  buyers = [
    { id: 'dst_karim', name: 'Karim', billable: true, balance_minor: 5_403_500, last_paid_on: '2026-09-01' },
    { id: 'dst_nadeem', name: 'Nadeem', billable: true, balance_minor: 475_000, last_paid_on: null },
    { id: 'dst_bibi', name: 'Bibi', billable: true, balance_minor: 0, last_paid_on: null },
  ];
  listed: Record<string, string>[] = [];
  list(kind: string, query: Record<string, string>): Promise<unknown> {
    this.listed.push({ kind, ...query });
    return Promise.resolve({ items: this.buyers, owed: { total_minor: 5_878_500, buyers: 2, credit_minor: 0 } });
  }
}

describe('TodayBoard', () => {
  afterEach(() => TestBed.resetTestingModule());

  // Session Board redesign: the per-session lines moved up into the shell's
  // session board (session-board.spec.ts pins their states and links). This
  // screen keeps the rules that are about the WHOLE day: payroll prompting,
  // the all-clear, and an empty farm reading as done.

  async function render(api: BoardApi) {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: RegistryApi, useValue: api },
      ],
    });
    const fixture = TestBed.createComponent(TodayBoard);
    fixture.detectChanges();
    await fixture.whenStable();
    // The herd and the buyers are read once the board is in.
    await new Promise((r) => setTimeout(r, 0));
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('prompts about LAST month and states this one without flagging it', async () => {
    // The current month is outstanding for the whole of it, so a warning line
    // every day from the 1st to the 30th is one nobody reads by the 3rd.
    const el = await render(new BoardApi());
    const prev = el.querySelector('[data-role="payroll-previous"]')!;
    expect(prev.textContent).toContain('August 2026');
    expect(prev.textContent).toContain('2 of 2 salaried still to enter');
    expect(prev.getAttribute('data-severity')).toBe('warning');
    const current = el.querySelector('[data-role="payroll-current"]')!;
    expect(current.textContent).toContain('September 2026');
    expect(current.getAttribute('data-severity')).toBe('none');
  });

  it('drops the last-month prompt entirely once it is settled', async () => {
    const api = new BoardApi();
    api.board.payroll_previous = null;
    const el = await render(api);
    expect(el.querySelector('[data-role="payroll-previous"]')).toBeNull();
  });

  it('says so plainly when there is nothing to do', async () => {
    const api = new BoardApi();
    api.board.milking.forEach((s) => { s.complete = true; s.recorded = s.expected; });
    api.board.dispatch.forEach((s) => { s.complete = true; s.recorded = s.expected; });
    api.board.payroll_previous = null;
    const el = await render(api);
    const clear = el.querySelector('[data-role="all-clear"]')!;
    expect(clear.textContent).toContain('Nothing needs you right now');
    expect(clear.textContent).toContain('This does not mean wages have been paid');
  });

  it('does NOT say all-clear while last month is unpaid', async () => {
    // The one wrong thing this screen could say, because it is the line
    // somebody would trust without checking.
    const api = new BoardApi();
    api.board.milking.forEach((s) => { s.complete = true; s.recorded = s.expected; });
    api.board.dispatch.forEach((s) => { s.complete = true; s.recorded = s.expected; });
    const el = await render(api);
    expect(el.querySelector('[data-role="all-clear"]')).toBeNull();
  });

  it('reads an empty farm as done rather than as outstanding work', async () => {
    const api = new BoardApi();
    api.board.milking = [
      { session: 'morning', expected: 0, recorded: 0, complete: true },
      { session: 'evening', expected: 0, recorded: 0, complete: true },
    ];
    api.board.dispatch = structuredClone(api.board.milking);
    api.board.payroll = { from_on: '2026-09-01', to_on: '2026-09-30', outstanding: 0, permanent: 0 };
    api.board.payroll_previous = null;
    const el = await render(api);
    expect(el.querySelector('[data-role="all-clear"]')).toBeTruthy();
    expect(el.querySelector('[data-severity="danger"], [data-severity="warning"]')).toBeNull();
  });

  it('does NOT say all-clear while an earlier day is not entered', async () => {
    const api = new BoardApi();
    api.board.milking.forEach((s) => { s.complete = true; s.recorded = s.expected; });
    api.board.dispatch.forEach((s) => { s.complete = true; s.recorded = s.expected; });
    api.board.payroll_previous = null;
    api.board.earlier.dispatch = [{ occurred_on: '2026-09-06', session: 'evening', expected_standing: 2, recorded_standing: 0, missing: ['Karim', 'Home'] }];
    api.board.earlier.dispatch_total = 1;
    const el = await render(api);
    expect(el.querySelector('[data-role="all-clear"]')).toBeNull();
    expect(el.querySelector('[data-role="work"]')!.textContent).toContain('Not entered');
  });

  it('says who owes how much, most first, and when each last paid', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-07T10:00:00Z') });
    try {
      const api = new BoardApi();
      const el = await render(api);
      expect(api.listed).toEqual([expect.objectContaining({ kind: 'destinations', sort: 'balance', direction: 'desc' })]);
      const owed = el.querySelector('[data-role="owed"]')!;
      expect(owed.querySelector('[data-role="owed-total"]')!.textContent).toContain('Rs 58,785.00');
      expect(owed.textContent).toContain('owed to you by 2 buyers');
      expect([...owed.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('th, td')].map((c) => c.textContent!.trim()))).toEqual([
        ['Karim', '1 Sep', 'Rs 54,035.00'], ['Nadeem', 'never', 'Rs 4,750.00'],
      ]);
    } finally { vi.useRealTimers(); }
  });

  it('never calls a session of another day "Now"', async () => {
    // The board's own clock is September; the farm's is not.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-09T10:00:00Z') });
    const api = new BoardApi();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter([{ path: '', component: TodayBoard }]), { provide: RegistryApi, useValue: api }],
    });
    const h = await RouterTestingHarness.create('/?on=2026-09-07');
    await h.fixture.whenStable();
    vi.useRealTimers();
    const badge = h.routeNativeElement!.querySelector('[data-item="current"] .badge')!;
    expect(badge.textContent).toBe('Not recorded');
  });

  it('names a lowest day only when one day really was lower', async () => {
    const day = (n: number, produced: number) => ({ on: `2026-09-0${n}`, produced, dispatched: null, dispatchPending: 0, dispatchMissing: 0, coverage: { pending: 0, missing: 0 } });
    const show = async (litres: number[]) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-07T10:00:00Z') });
      const api = new BoardApi();
      Object.assign(api, { analytics: () => Promise.resolve({ scope: { on: '2026-09-07', inProgress: true }, buckets: litres.map((l, i) => day(i + 2, l)) }) });
      const el = await render(api);
      await new Promise((r) => setTimeout(r, 20));
      const text = el.querySelector('[data-role="milk-week"]')!.textContent!;
      expect(el.querySelector('[data-role="milk-week"] a')?.getAttribute('href')).toBe('/analytics');
      TestBed.resetTestingModule();
      vi.useRealTimers();
      return text;
    };
    expect(await show([28, 28, 28])).not.toContain('lowest');
    expect(await show([28, 24, 28])).toContain('lowest 3 Sep (24 L)');
  });

  it('keeps the herd set-up to one row on a farm that already records milk', async () => {
    const api = new BoardApi();
    api.animals = [];
    const el = await render(api);
    expect(el.querySelector('[data-role="setup"]')).toBeNull();
    const row = el.querySelector('[data-item="herd-setup"]')!;
    expect(row.textContent).toContain('When ready');
    expect(row.getAttribute('href')).toBe('/animals/new');
    expect(el.textContent).not.toContain('The registry is empty');
  });

  it('shows the full set-up only when nothing at all is recorded', async () => {
    const api = new BoardApi();
    api.animals = []; api.buyers = [];
    api.board.milking.forEach((s) => { s.expected = 0; s.recorded = 0; s.complete = true; });
    api.board.dispatch = structuredClone(api.board.milking);
    api.board.payroll = { from_on: '2026-09-01', to_on: '2026-09-30', outstanding: 0, permanent: 0 };
    api.board.payroll_previous = null;
    api.list = () => Promise.resolve({ items: [], owed: { total_minor: 0, buyers: 0, credit_minor: 0 } });
    const el = await render(api);
    expect(el.querySelector('[data-role="setup"]')).toBeTruthy();
    expect(el.querySelector('[data-role="owed"]')).toBeNull();
  });
});

describe('the free milk day on Today', () => {
  afterEach(() => TestBed.resetTestingModule());
  const DAY = { on: '2027-01-19', confirmed: false, announced_on: null, evenings: ['2027-01-08', '2027-01-09'] };
  const words = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();

  async function render(on: string, day: FreeMilkDay | null, recording = true) {
    const api = new BoardApi() as BoardApi & Record<string, unknown>;
    api.board.on = on;
    api.board.free_milk = day;
    const sent: unknown[] = [];
    const answer = (confirmed: boolean) => async (body: { announced_on: string }) => {
      sent.push([confirmed ? 'save' : 'clear', body]);
      return { free_milk: { ...DAY, confirmed, announced_on: confirmed ? body.announced_on : null, on: body.announced_on === '2027-01-08' ? '2027-01-18' : '2027-01-19' } };
    };
    api['saveMoon'] = answer(true);
    api['clearMoon'] = answer(false);
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter([]), { provide: RegistryApi, useValue: api }],
    });
    if (recording) TestBed.inject(Session).set('direct_entry', 'tester');
    const f = TestBed.createComponent(TodayBoard);
    f.detectChanges();
    await f.whenStable();
    await new Promise((r) => setTimeout(r, 0));
    await f.whenStable();
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const press = async (role: string) => {
      el.querySelector<HTMLButtonElement>(`[data-role="${role}"]`)!.click();
      await f.whenStable();
      f.detectChanges();
    };
    return { el, sent, press, card: () => el.querySelector('[data-role="free-milk"]') };
  }

  it('says about when before the moon, and offers no evening that has not come', async () => {
    const { card, el } = await render('2027-01-05', DAY);
    expect(words(card())).toContain('expected about Tue 19 January');
    expect(words(card())).toContain('Fri 8 or Sat 9 January');
    expect(el.querySelectorAll('[data-role^="moon-"]').length).toBe(0);
  });

  it('fixes the day with one tap, and lets it be changed or taken back', async () => {
    const { card, el, sent, press } = await render('2027-01-09', DAY);
    expect([...el.querySelectorAll('[data-role^="moon-"]')].map(words)).toEqual(['Fri 8 January', 'Sat 9 January']);
    await press('moon-2027-01-08');
    expect(sent).toEqual([['save', { announced_on: '2027-01-08', source_form: 'direct_entry', recorded_by: 'tester' }]]);
    expect(words(card())).toContain('Mon 18 January');
    expect(words(card())).not.toContain('about');
    expect(el.querySelectorAll('[data-role^="moon-"]').length).toBe(0);

    await press('change-moon');
    await press('moon-2027-01-09');
    expect(words(card())).toContain('Tue 19 January');
    await press('change-moon');
    await press('clear-moon');
    expect(sent.at(-1)).toEqual(['clear', { announced_on: '2027-01-09', source_form: 'direct_entry', recorded_by: 'tester' }]);
    expect(words(card())).toContain('expected about');
  });

  it('offers only the evenings that have come', async () => {
    const { el } = await render('2027-01-08', DAY);
    expect([...el.querySelectorAll('[data-role^="moon-"]')].map(words)).toEqual(['Fri 8 January']);
  });

  it('asks to start recording first, and saves nothing until then', async () => {
    const { card, el, sent } = await render('2027-01-09', DAY, false);
    expect(el.querySelectorAll('[data-role^="moon-"]').length).toBe(0);
    card()!.querySelector<HTMLButtonElement>('app-session-required button')!.click();
    expect(TestBed.inject(Session).setupOpen()).toBe(true);
    expect(sent).toEqual([]);
  });

  it('leads the page on the day itself and opens the sheet that has the button', async () => {
    const { card, el } = await render('2027-01-19', { ...DAY, confirmed: true, announced_on: '2027-01-09' });
    expect(words(card())).toContain('today');
    const link = card()!.querySelector('a')!;
    expect(link.getAttribute('href')).toMatch(/^\/milk\/dispatch\/session\?on=2027-01-19&session=(morning|evening)$/);
    const list = el.querySelector('[data-role="work"]')!;
    expect(card()!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('comes after the work on other days, and is absent when there is none', async () => {
    const { card, el } = await render('2027-01-05', DAY);
    const list = el.querySelector('[data-role="work"]')!;
    expect(card()!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    TestBed.resetTestingModule();
    expect((await render('2027-01-02', null)).card()).toBeNull();
  });
});

describe('TodayBoard ?on=', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('opens the day the URL asks for, with no date control on the page', async () => {
    // Same call /check makes for as_of: the parameter exists so a day can be
    // reproduced from a link, but a picker would turn the landing page into a
    // history browser and make "nothing outstanding" ambiguous about when.
    const asked: string[] = [];
    const api = {
      storage: () => Promise.resolve({ info: { storage: ':memory:', memory: true }, reachable: true }),
      today: (on: string) => {
        asked.push(on);
        return Promise.resolve({ ...structuredClone(BOARD), on });
      },
    };
    const harness = await harnessWith(api, '/?on=2026-08-14');
    expect(asked.at(-1)).toBe('2026-08-14');
    const el = harness.fixture.nativeElement as HTMLElement;
    expect(el.querySelector('input[type="date"]')).toBeNull();
    expect(el.querySelector('[data-role="date"]')!.textContent).toContain('14 August 2026');
  });
});

// ---------------------------------------------------------------------------
// Browsing without a recording session
// ---------------------------------------------------------------------------

describe('reads without a session', () => {
  afterEach(() => TestBed.resetTestingModule());

  /** Like harnessWith, but WITHOUT setting the session. */
  async function browse(api: unknown, url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter(routes, withComponentInputBinding()),
        { provide: RegistryApi, useValue: api },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await harness.fixture.whenStable();
    harness.detectChanges();
    return harness.fixture.nativeElement as HTMLElement;
  }

  const boardApi = {
    storage: () => Promise.resolve({ info: { storage: ':memory:', memory: true }, reachable: true }),
    today: () => Promise.resolve(structuredClone(BOARD)),
  };

  it('renders the day board with no session set, and says nothing is being recorded', async () => {
    // This is the whole complaint: the shell used to refuse to render ANY route
    // until provenance was declared, so looking at a balance meant declaring a
    // transcription session you were not about to have.
    const el = await browse(boardApi, '/');
    expect(el.querySelector('[data-role="session-board"] [data-slot="milk-morning"]')).toBeTruthy();
    expect(el.querySelector('[data-role="gate"]')).toBeNull();
    expect(el.querySelector('[data-role="browsing"]')!.textContent).toContain(
      'nothing is being recorded',
    );
  });

  it('keeps the nav reachable while browsing', async () => {
    // It used to be hidden with the outlet, so somebody who only wanted to look
    // something up could not see where to look.
    const el = await browse(boardApi, '/');
    expect(el.querySelector('[data-role="nav"]')).toBeTruthy();
    expect(el.querySelector('[data-role="nav-today"]')).toBeTruthy();
  });

  it('GATES a route that is nothing but a form', async () => {
    // /animals/new has nothing to browse, so arriving without a session asks
    // immediately rather than rendering a form whose submit is a prompt.
    const el = await browse(
      { storage: boardApi.storage, identifierValues: () => Promise.resolve({ observed_by: [], acquired_from: [], sire_ref: [] }) },
      '/animals/new',
    );
    expect(el.querySelector('[data-role="gate"]')).toBeTruthy();
  });

  it('replaces a submit control with the prompt on a mixed screen', async () => {
    const api = {
      storage: boardApi.storage,
      people: () => Promise.resolve([
        {
          person_id: 'per_1', identifier: 'imran', name: 'Imran', engaged: true,
          balance_minor: 0, last_period_on: null, last_payment_on: null,
        },
      ]),
    };
    const items = await api.people();
    const el = await browse({...api, list: () => Promise.resolve({items,page:1,pageSize:25,totalItems:items.length,totalPages:1,sort:'identifier',direction:'asc'})}, '/labour/people');
    // The list -- a pure read -- is there.
    expect(el.querySelector('[data-role="people-table"]')).toBeTruthy();
    // The form opens on demand (it used to sit permanently under the table).
    el.querySelector<HTMLButtonElement>('[data-role="show-add-person"]')!.click();
    await new Promise((r) => setTimeout(r));
    // The submit is not, and the prompt stands where it was.
    expect(el.querySelector('[data-role="add-person"] button[type="submit"]')).toBeNull();
    const prompt = el.querySelector('[data-role="session-required"]')!;
    expect(prompt.textContent).toContain('cannot be saved yet');
    expect(prompt.querySelector('[data-role="start-recording"]')).toBeTruthy();
  });
});
