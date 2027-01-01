import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RegistryApi } from './api';
import { VerificationPanel } from './verification-panel/verification-panel';
import { dayText } from './labour-format';
import { farmToday } from './today';
import { errorText, precisionWords, violationHeading } from './check-presentation';

const summary = (quality: string, count: number) => ({ quality, count, mean_days: count ? 530 : null, min_days: count ? 523 : null, max_days: count ? 538 : null });

function verification() {
  return {
    as_of: '2026-11-09',
    counts: { animals: 31, events: 70, lactations: 17, milkings: 28 },
    violations: [
      { invariant: 3, name: 'one-origin-event', detail: 'animal BD-0007 has no birth or acquired event', target: { kind: 'animal', id: 'BD-0007' } },
    ],
    labour: [],
    histogram: [
      { source_form: 'recall', date_precision: 'day', count: 5 },
      { source_form: 'recall', date_precision: 'month', count: 40 },
    ],
    intervals: {
      intervals: [
        { animal_id: 'BD-0002', ordinal: 1, from_on: '2021-06-01', to_on: '2022-12-01', from_precision: 'month', to_precision: 'month', days: 548, quality: 'approximate' },
      ],
      measured: summary('measured', 0),
      approximate: summary('approximate', 1),
      caveat: 'server caveat',
    },
    milking: {
      rows: 12, measured: 10, milked_not_measured: 1, not_milked: 1, sessions: 2, complete_sessions: 1,
      first_on: '2026-11-08', last_on: '2026-11-08',
      recent: [
        { occurred_on: '2026-11-08', session: 'evening', expected: 6, recorded: 4, measured: 2 },
        { occurred_on: '2026-11-08', session: 'morning', expected: 6, recorded: 6, measured: 6 },
      ],
      unanswered: [
        { occurred_on: '2026-11-08', session: 'evening', expected: 6, recorded: 4, measured: 2 },
      ],
      caveat: 'server caveat',
    },
    feeding: { first_on: '2026-10-01' as string | null, through: '2026-11-08', missing: 0, unrecorded: [] as string[] },
  };
}

function reconciliation(over: object = {}) {
  return {
    from: '2026-10-11', to: '2026-11-09', produced_measured: 0, measured_rows: 0, not_measured_rows: 0,
    not_milked_rows: 0, expected_milking_rows: 0, missing_milking_rows: 0, dispatched_sold: 40,
    dispatched_home: 0, dispatched_total: 40, billed_minor: 0, gap_litres: -40, gap_pct: null,
    gap_pct_withheld_because: 'nothing measured', sessions: 58, complete_sessions: 58, incomplete: [],
    off_schedule: [], interpretation: 'server interpretation', ...over,
  };
}

/** Every milking answered, so only dispatch can put something on the list. */
function answered() {
  const v = verification();
  v.milking.complete_sessions = 2;
  v.milking.unanswered = [];
  return v;
}

async function mountWith(v: unknown, r: () => Promise<unknown>) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: RegistryApi, useValue: { verification: async () => v, reconcile: r } },
    ],
  });
  const f = TestBed.createComponent(VerificationPanel);
  f.detectChanges();
  await new Promise((resolve) => setTimeout(resolve, 0));
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return {
    items: Array.from(el.querySelectorAll('[data-role="attention-item"]')).map((i) =>
      i.querySelector('span')!.textContent!.trim(),
    ),
    links: Array.from(el.querySelectorAll('[data-role="attention-item"] a')).map((a) => a.getAttribute('href')),
    clear: el.querySelector('[data-role="attention-none"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
  };
}

async function mount() {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: RegistryApi, useValue: { verification: async () => verification(), reconcile: async () => { throw new Error('offline'); } } },
    ],
  });
  const f = TestBed.createComponent(VerificationPanel);
  f.detectChanges();
  await new Promise((r) => setTimeout(r, 0));
  f.detectChanges();
  return f;
}

describe('Check, ordered by consequence', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('opens with what needs an answer, in words, with the sheet that answers it', async () => {
    const f = await mount();
    const el = f.nativeElement as HTMLElement;
    const first = el.querySelector('section');
    expect(first?.getAttribute('data-role')).toBe('needs-answer');
    const items = Array.from(el.querySelectorAll('[data-role="attention-item"]'));
    expect(items.length).toBe(1);
    expect(items[0].textContent).toContain('8 Nov 2026 evening milking: 2 animals not answered');
    expect(items[0].querySelector('a')?.getAttribute('href')).toContain('/milk/milking?on=2026-11-08&session=evening');
    expect(el.textContent).toContain('1 contradiction in the records');
  });

  it('shows a contradiction in plain words with a link to the animal, technical code last', async () => {
    const f = await mount();
    const li = (f.nativeElement as HTMLElement).querySelector('[data-role="violations"] li')!;
    expect(li.querySelector('h4')?.textContent).toBe('Birth or purchase missing, or recorded twice');
    expect(li.textContent).toContain('Animal BD-0007 has no birth');
    expect(li.querySelector('a')?.getAttribute('href')).toBe('/animals/BD-0007');
    expect(li.lastElementChild?.tagName).toBe('DETAILS');
  });

  it('dates a month-only calving to the month, never an invented day', async () => {
    const f = await mount();
    const row = (f.nativeElement as HTMLElement).querySelector('[data-role="intervals"] tbody tr')!;
    expect(row.textContent).toContain('Jun 2021');
    expect(row.textContent).not.toContain('1 Jun 2021');
  });

  it('does the backfill sum: exact days out of all dates, per source', async () => {
    const f = await mount();
    expect((f.nativeElement as HTMLElement).querySelector('[data-role="exact-share"]')?.textContent).toContain(
      '5 of 45 dates give an exact day (11%)',
    );
  });

  it('says "not answered" in words, not only in amber', async () => {
    const f = await mount();
    const cells = Array.from((f.nativeElement as HTMLElement).querySelectorAll('[data-role="milking-sessions"] td'));
    expect(cells.some((c) => c.textContent!.includes('4 of 6 · 2 not answered'))).toBe(true);
  });

  it('never prints an ISO date or an error class name', async () => {
    const f = await mount();
    const text = (f.nativeElement as HTMLElement).textContent!;
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(text).not.toContain('Error:');
    expect(errorText(new Error('ApiError: The server failed'))).toBe('The server failed');
    expect(precisionWords('month')).toBe('Month only');
    expect(violationHeading('some_new_rule')).toBe('Some new rule');
  });
});

describe('Check never gives a false all-clear', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('names a session nobody entered, and links to its sheet', async () => {
    const page = await mountWith(answered(), async () =>
      reconciliation({
        complete_sessions: 57,
        incomplete: [{ occurred_on: '2026-11-08', session: 'evening', expected_standing: 4, recorded_standing: 0, missing: [] }],
      }),
    );
    expect(page.items).toEqual(['8 Nov 2026 evening dispatch: not entered']);
    expect(page.links[0]).toContain('/milk/dispatch?on=2026-11-08&session=evening');
    expect(page.clear).toBeNull();
  });

  it('names an unanswered milking that is older than the recent ones', async () => {
    const v = answered();
    v.milking.complete_sessions = 1;
    v.milking.unanswered = [
      { occurred_on: '2026-10-20', session: 'morning', expected: 6, recorded: 0, measured: 0 },
    ];
    const page = await mountWith(v, async () => reconciliation());
    expect(page.items).toEqual(['20 Oct 2026 morning milking: not entered']);
  });

  it('counts the sessions the list has no room for', async () => {
    const page = await mountWith(answered(), async () =>
      reconciliation({
        complete_sessions: 48,
        incomplete: [{ occurred_on: '2026-11-08', session: 'evening', expected_standing: 4, recorded_standing: 0, missing: [] }],
      }),
    );
    expect(page.items[1]).toBe('9 older dispatch sessions are waiting too');
  });

  it('says which days the all-clear covers', async () => {
    const page = await mountWith(answered(), async () => reconciliation());
    expect(page.clear).toBe(
      'No milking or dispatch session from 11 Oct 2026 to 9 Nov 2026 is waiting for an answer.' +
        ' Feeding is recorded for every day from 1 Oct 2026 to 8 Nov 2026.',
    );
  });

  it('leaves today out of the all-clear, because its sessions may still be open', async () => {
    const today = farmToday();
    const [y, m, d] = today.split('-').map(Number);
    const yesterday = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
    const page = await mountWith({ ...answered(), as_of: today }, async () => reconciliation({ to: today }));
    expect(page.clear).toContain(`to ${dayText(yesterday)} is waiting`);
    expect(page.clear).toContain("Today's sessions are on the Today page.");
  });

  it('does not vouch for dispatch when dispatch could not be read', async () => {
    const page = await mountWith(answered(), async () => { throw new Error('offline'); });
    expect(page.clear).toBe(
      'No milking session is waiting for an answer. Dispatch could not be checked.' +
        ' Feeding is recorded for every day from 1 Oct 2026 to 8 Nov 2026.',
    );
  });

  it('does not vouch for milking that was never recorded', async () => {
    const v = answered();
    Object.assign(v.milking, { rows: 0, sessions: 0, complete_sessions: 0, recent: [] });
    const page = await mountWith(v, async () => reconciliation());
    expect(page.clear).toBe(
      'No dispatch session from 11 Oct 2026 to 9 Nov 2026 is waiting for an answer. No milking has been recorded yet.' +
        ' Feeding is recorded for every day from 1 Oct 2026 to 8 Nov 2026.',
    );
  });

  it('names a past day with no feeding recorded, and links to that day', async () => {
    const v = answered();
    Object.assign(v.feeding, { missing: 2, unrecorded: ['2026-11-08', '2026-11-03'] });
    const page = await mountWith(v, async () => reconciliation());
    expect(page.items).toEqual(['8 Nov 2026 feeding: not entered', '3 Nov 2026 feeding: not entered']);
    expect(page.links).toEqual(['/feed/daily/2026-11-08', '/feed/daily/2026-11-03']);
    expect(page.clear).toBeNull();
  });

  it('counts the feeding days the list has no room for', async () => {
    const v = answered();
    Object.assign(v.feeding, { missing: 3, unrecorded: ['2026-11-08', '2026-11-03'] });
    expect((await mountWith(v, async () => reconciliation())).items[2]).toBe('1 older feeding day is waiting too');
  });

  it('does not vouch for feeding that was never recorded', async () => {
    const v = answered();
    v.feeding.first_on = null;
    expect((await mountWith(v, async () => reconciliation())).clear).toContain('No feeding has been recorded yet.');
  });

  it('claims nothing about feeding that only began today', async () => {
    const v = answered();
    v.feeding.first_on = '2026-11-09';
    expect((await mountWith(v, async () => reconciliation())).clear).not.toContain('eeding');
  });
});
