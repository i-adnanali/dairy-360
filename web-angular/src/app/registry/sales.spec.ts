import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';

import { DispatchSheetScreen } from "./dispatch-sheet/dispatch-sheet";
import { DestinationsList } from "./destinations-list/destinations-list";
import { RegistryApi, ApiError } from './api';
import { Session } from './session';
import {
  amountMinor,
  formatMinor,
  formatRate,
  minorToRupees,
  perLitreLabel,
  rupeesToMinor,
} from './money';
import type { Dispatch, DispatchSheet, SheetRow } from './types';

// ---------------------------------------------------------------------------
// money -- the factor of forty
// ---------------------------------------------------------------------------

describe('money', () => {
  it('AGREES WITH THE SERVER on the worked example', () => {
    // server/src/registry/money.ts asserts this exact figure. The two
    // implementations exist because the sheet needs a running total before the
    // server has seen one; this is the spec that pins them together, the same
    // way compareEvents() is pinned to the SQL ordering it duplicates.
    expect(amountMinor(12.5, 700_000, 40)).toBe(218_750);
    expect(formatMinor(218_750)).toBe('Rs 2,187.50');
  });

  it('is 40x wrong with the lot size lost, which is why it has no default', () => {
    expect(amountMinor(10, 700_000, 40)).toBe(175_000);
    expect(amountMinor(10, 700_000, 1)).toBe(7_000_000);
  });

  it('shows a rate AS AGREED and never converts it to per-litre', () => {
    expect(formatRate(700_000, 40)).toBe('Rs 7,000.00 / 40 L');
    expect(formatRate(700_000, 40)).not.toContain('175');
  });

  it('shows the per-litre rate back only as a check', () => {
    expect(perLitreLabel(700_000, 40)).toBe('Rs 175.00 per litre');
  });

  it('always shows two decimals so a column can be scanned', () => {
    expect(formatMinor(0)).toBe('Rs 0.00');
    expect(formatMinor(700_000)).toBe('Rs 7,000.00');
    expect(formatMinor(123_456_789)).toBe('Rs 1,234,567.89');
    expect(formatMinor(-31_290)).toBe('-Rs 312.90');
  });

  it('parses typed rupees, and REFUSES anything it cannot round-trip', () => {
    expect(rupeesToMinor('7000')).toBe(700_000);
    expect(rupeesToMinor('7,000')).toBe(700_000);
    expect(rupeesToMinor('7000.50')).toBe(700_050);
    // Refused rather than coerced: a silently-dropped third decimal is money
    // going missing at the one boundary where a person is typing.
    expect(rupeesToMinor('7000.505')).toBeNull();
    expect(rupeesToMinor('')).toBeNull();
    expect(rupeesToMinor('abc')).toBeNull();
    expect(rupeesToMinor('-500')).toBeNull();
  });

  it('round-trips back to an editable string', () => {
    expect(minorToRupees(700_000)).toBe('7000');
    expect(minorToRupees(700_050)).toBe('7000.50');
  });

  it('never produces a plausible number from nonsense', () => {
    expect(amountMinor(Number.NaN, 700_000, 40)).toBe(0);
    expect(amountMinor(10, 700_000, 0)).toBe(0);
    expect(amountMinor(-1, 700_000, 40)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The dispatch sheet
// ---------------------------------------------------------------------------

const row = (over: Partial<SheetRow> & Pick<SheetRow, 'destination_id' | 'name'>): SheetRow => ({
  kind: 'dodhi',
  billable: true,
  standing: true,
  existing: null,
  previous: null,
  price: {
    id: 'prc_1',
    destination_id: over.destination_id,
    effective_from: '2026-01-01',
    price_minor: 700_000,
    price_unit_litres: 40,
    recorded_by: 'a',
    recorded_at: 't',
    note: null,
  },
  ...over,
});

const SHEET: DispatchSheet = {
  occurred_on: '2026-02-01',
  session: 'morning',
  previous_session: { occurred_on: '2026-01-31', session: 'morning' },
  standing: [
    row({ destination_id: 'dst_dodhi', name: 'Bashir' }),
    row({ destination_id: 'dst_home', name: 'Home', kind: 'home', billable: false, price: null }),
  ],
  occasional: [
    row({ destination_id: 'dst_ali', name: 'Ali', kind: 'household', standing: false }),
  ],
  litres: 0,
  amount_minor: 0,
  produced: {
    measured_litres: 22,
    measured: 3,
    not_measured: 0,
    not_milked: 0,
    expected: 3,
    recorded: 3,
  },
};

class FakeApi {
  sheet: DispatchSheet = structuredClone(SHEET);
  saved: Record<string, unknown> | null = null;

  /** The sheet's IdentifierInput asks for these on construction. */
  identifierValues(): Promise<{ observed_by: string[]; acquired_from: string[]; sire_ref: string[] }> {
    return Promise.resolve({ observed_by: ['imran', 'abdul'], acquired_from: [], sire_ref: [] });
  }

  dispatchSheet(): Promise<DispatchSheet> {
    return Promise.resolve(structuredClone(this.sheet));
  }
  saveDispatchSession(body: Record<string, unknown>): Promise<unknown> {
    this.saved = body;
    return Promise.resolve({
      occurred_on: '2026-02-01', session: 'morning',
      written: 2, taken: 2, none: 0, updated: 0, litres: 15, amount_minor: 218_750,
    });
  }
}

async function renderSheet(api: FakeApi, recording = true) {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      { provide: RegistryApi, useValue: api },
    ],
  });
  const session = TestBed.inject(Session);
  if (recording) session.set('direct_entry', 'adnan');

  const fixture = TestBed.createComponent(DispatchSheetScreen);
  fixture.detectChanges();
  // The effect that loads the sheet resolves on a microtask; without the tick
  // the component still renders its empty state.
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('DispatchSheetScreen', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('SPLITS the sheet: standing must be answered, occasional must not', async () => {
    const { el } = await renderSheet(new FakeApi());
    expect(el.querySelector('[data-role="standing-head"]')!.textContent).toContain(
      'leave none of these unanswered',
    );
    expect(el.querySelector('[data-role="occasional-head"]')!.textContent).toContain(
      'nothing to answer here',
    );
    // The occasional row is not an input until someone says it took milk.
    expect(el.querySelector('[data-role="add-dst_ali"]')).not.toBeNull();
    expect(el.querySelector('[data-role="litres-dst_ali"]')).toBeNull();
  });

  it('BLOCKS THE SAVE on an unanswered standing destination, and NAMES it', async () => {
    // Named, not counted: "2 left" makes the operator hunt, and the hunt is
    // where one gets skipped.
    const { el } = await renderSheet(new FakeApi());
    const blocked = el.querySelector('[data-role="blocked"]')!;
    expect(blocked.textContent).toContain('Bashir');
    expect(blocked.textContent).toContain('Home');
    expect((el.querySelector('[data-role="submit"]') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
  });

  it('does NOT block on an untouched occasional destination', async () => {
    const { fixture, el } = await renderSheet(new FakeApi());
    for (const id of ['dst_dodhi', 'dst_home']) {
      const input = el.querySelector(`[data-role="litres-${id}"]`) as HTMLInputElement;
      input.value = '12';
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    expect(el.querySelector('[data-role="blocked"]')).toBeNull();
    expect((el.querySelector('[data-role="submit"]') as HTMLButtonElement).getAttribute('aria-disabled')).toBeNull();
  });

  it('shows the rate AS AGREED, and the amount it produces', async () => {
    const { fixture, el } = await renderSheet(new FakeApi());
    const input = el.querySelector('[data-role="litres-dst_dodhi"]') as HTMLInputElement;
    input.value = '12.5';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const dodhiRow = el.querySelector('[data-row="dst_dodhi"]')!;
    expect(dodhiRow.querySelector('[data-role="rate"]')!.textContent).toContain('Rs 7,000.00 / 40 L');
    expect(el.querySelector('[data-role="amount-dst_dodhi"]')!.textContent).toContain('Rs 2,187.50');
  });

  it('marks home as kept rather than sold, and never prices it', async () => {
    const { fixture, el } = await renderSheet(new FakeApi());
    const homeRow = el.querySelector('[data-row="dst_home"]')!;
    expect(homeRow.querySelector('[data-role="not-billed"]')!.textContent).toContain('kept, not sold');
    expect(homeRow.querySelector('[data-role="rate"]')!.textContent).toContain('not billed');

    const input = el.querySelector('[data-role="litres-dst_home"]') as HTMLInputElement;
    input.value = '3';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // WAS AN EM DASH, AND THE DASH WAS THE WRONG ANSWER. §15 rule 1: "an
    // absence is named, not blanked ... The one dash permitted is §6's
    // no-record state, which is the absence of an answer rather than an
    // answer." Home milk having no amount is not a missing record -- it is a
    // destination that is not billed, which the rate column beside it has
    // always said in words. So the amount says it too.
    //
    // The test's own name is "never prices it", and `not billed` keeps that
    // promise more legibly than a dash did.
    const amount = el.querySelector('[data-role="amount-dst_home"]')!;
    expect(amount.textContent).toContain('not billed');
    // §6's third state: an answer was given, so it is italic and it is words.
    expect(amount.querySelector('[data-certainty="absent"]')).not.toBeNull();
  });

  it('sends only rows with an answer -- an absent neighbour is not an omission', async () => {
    const api = new FakeApi();
    const { fixture, el } = await renderSheet(api);
    for (const [id, v] of [['dst_dodhi', '12.5'], ['dst_home', '3']] as const) {
      const input = el.querySelector(`[data-role="litres-${id}"]`) as HTMLInputElement;
      input.value = v;
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    const entries = api.saved!['entries'] as { destination_id: string }[];
    expect(entries.map((e) => e.destination_id).sort()).toEqual(['dst_dodhi', 'dst_home']);
  });

  it('clearing a number returns the row to untouched rather than to a zero', async () => {
    // A zero would be a claim that they came and took nothing, which is what
    // "nothing taken" is for.
    const { fixture, el } = await renderSheet(new FakeApi());
    const input = el.querySelector('[data-role="litres-dst_dodhi"]') as HTMLInputElement;
    input.value = '12';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    input.value = '';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelector('[data-role="blocked"]')!.textContent).toContain('Bashir');
  });

  it('opens a session where nobody is expected, and still offers whoever came', async () => {
    const api = new FakeApi();
    api.sheet.session = 'evening';
    api.sheet.standing = [];
    const { fixture, el } = await renderSheet(api);
    expect(el.querySelector('[data-role="standing-head"]')).toBeNull();
    expect(el.querySelector('[data-role="nobody-expected"]')!.textContent).toContain(
      'Nobody is expected',
    );
    (el.querySelector('[data-role="add-dst_ali"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('[data-role="litres-dst_ali"]')).not.toBeNull();
    expect((el.querySelector('[data-role="submit"]') as HTMLButtonElement).getAttribute('aria-disabled')).toBeNull();
  });

  // --- reopening a saved session -------------------------------------------

  const savedRow = (id: string, litres: number, over: Partial<Dispatch> = {}): Dispatch => ({
    id: 'dsp_' + id, destination_id: id, occurred_on: '2026-02-01', session: 'morning', status: 'taken',
    litres, price_minor: 700_000, price_unit_litres: 40, reason: null, occurred_time: null,
    observed_by: 'Bilal', recorded_by: 'a', recorded_at: 't', source_form: 'recall', note: null, ...over,
  });
  function savedApi(ali: Partial<Dispatch> = {}) {
    const api = new FakeApi();
    api.sheet.standing[0].existing = savedRow('dst_dodhi', 40);
    api.sheet.standing[1].existing = savedRow('dst_home', 3, { price_minor: null, price_unit_litres: null });
    api.sheet.occasional[0].existing = savedRow('dst_ali', 4, ali);
    return api;
  }
  const by = (el: HTMLElement) => el.querySelector('[data-role="observed_by"]') as HTMLInputElement;
  async function submit(fixture: { whenStable(): Promise<unknown> }, el: HTMLElement) {
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await fixture.whenStable();
  }

  it('shows who handed over a saved session, and sends the name back', async () => {
    const api = savedApi();
    const { fixture, el } = await renderSheet(api);
    expect(by(el).value).toBe('Bilal');
    await submit(fixture, el);
    expect(api.saved!['observed_by']).toBe('Bilal');
  });

  it('clearing that name says so; two saved names are left alone unless one is typed', async () => {
    const api = savedApi();
    const { fixture, el } = await renderSheet(api);
    by(el).value = '';
    by(el).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await submit(fixture, el);
    expect(api.saved!['observed_by']).toBeNull();
    TestBed.resetTestingModule();

    const two = savedApi({ observed_by: 'Nadia' });
    const r = await renderSheet(two);
    expect(by(r.el).value).toBe('');
    expect(r.el.textContent).toContain('More than one name is saved');
    await submit(r.fixture, r.el);
    expect(two.saved).not.toHaveProperty('observed_by');
  });

  it("removes a saved extra who didn't come, in the same save, and says it will", async () => {
    const api = savedApi();
    const { fixture, el } = await renderSheet(api);
    (el.querySelector('[data-role="remove-dst_ali"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('[data-role="will-remove-dst_ali"]')).not.toBeNull();
    await submit(fixture, el);
    expect(api.saved!['removed']).toEqual(['dst_ali']);
    expect((api.saved!['entries'] as { destination_id: string }[]).map((e) => e.destination_id)).toEqual([
      'dst_dodhi', 'dst_home',
    ]);
  });

  it('asks to start recording when the keyboard saves before it is on, and keeps the figures', async () => {
    const api = new FakeApi();
    const { fixture, el } = await renderSheet(api, false);
    for (const id of ['dst_dodhi', 'dst_home']) {
      const input = el.querySelector(`[data-role="litres-${id}"]`) as HTMLInputElement;
      input.value = '12';
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await fixture.whenStable();
    fixture.detectChanges();
    const session = TestBed.inject(Session);
    expect(el.querySelector('[data-role="error-form"]')).toBeNull();
    expect([session.setupOpen(), session.purpose()]).toEqual([true, 'this session']);
    expect(api.saved).toBeNull();
    expect((el.querySelector('[data-role="litres-dst_dodhi"]') as HTMLInputElement).value).toBe('12');
    // Recording on, the same keystroke saves.
    session.set('direct_entry', 'adnan');
    fixture.detectChanges();
    el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await fixture.whenStable();
    expect(api.saved).not.toBeNull();
  });

  // --- the free milk day ----------------------------------------------------

  const FREE_REASON = 'Free milk day: all milk given away in the locality';
  /** A dodhi and a staff member expected, the house, and one place the free milk goes. */
  function freeApi(free: DispatchSheet['free_milk'] = 'confirmed') {
    const api = new FakeApi();
    const took = (litres: number) => ({ occurred_on: '2026-01-31', status: 'taken' as const, litres });
    api.sheet.free_milk = free;
    api.sheet.standing[0].previous = took(6);
    api.sheet.standing[1].previous = took(3);
    api.sheet.standing.push(row({ destination_id: 'dst_staff', name: 'Staff', kind: 'staff', billable: false, price: null, previous: took(1.5) }));
    api.sheet.occasional.push(row({ destination_id: 'dst_free', name: 'Given away', kind: 'other', billable: false, standing: false, price: null }));
    return api;
  }
  const words = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  async function press(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }, el: HTMLElement, role: string) {
    el.querySelector<HTMLButtonElement>(`[data-role="${role}"]`)!.click();
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('marks everyone but the house, asks for the litres given away, and saves as usual', async () => {
    const api = freeApi();
    const { fixture, el } = await renderSheet(api);
    expect(words(el.querySelector('[data-role="free-milk"]'))).toContain('This is the free milk day');
    await press(fixture, el, 'mark-free');
    expect(words(el.querySelector('[data-role="free-milk"]'))).toContain('took 7.5 L yesterday morning');
    expect(litres(el, 'dst_home').value).toBe('');
    expect(words(el.querySelector('[data-role="blocked"]'))).toContain('Home');

    typeInto(fixture, litres(el, 'dst_home'), '3');
    expect(words(el.querySelector('[data-role="free-milk"]'))).toContain('Enter the litres given away under Given away');
    typeInto(fixture, litres(el, 'dst_free'), '7');
    expect(words(el.querySelector('[data-role="free-milk"]'))).not.toContain('Enter the litres');
    await submit(fixture, el);
    expect(api.saved!['entries']).toEqual([
      { destination_id: 'dst_dodhi', status: 'none', reason: FREE_REASON },
      { destination_id: 'dst_home', status: 'taken', litres: 3 },
      { destination_id: 'dst_staff', status: 'none', reason: FREE_REASON },
      { destination_id: 'dst_free', status: 'taken', litres: 7 },
    ]);
  });

  it('does not save a free day without the litres given away', async () => {
    const api = freeApi();
    const { fixture, el } = await renderSheet(api);
    await press(fixture, el, 'mark-free');
    typeInto(fixture, litres(el, 'dst_home'), '3');
    await submit(fixture, el);
    expect(api.saved).toBeNull();
    expect(el.textContent).toContain('Enter valid non-negative litres for Given away');
  });

  it('undo puts back what was typed', async () => {
    const { fixture, el } = await renderSheet(freeApi());
    typeInto(fixture, litres(el, 'dst_dodhi'), '12');
    await press(fixture, el, 'mark-free');
    expect(litres(el, 'dst_dodhi').value).toBe('');
    await press(fixture, el, 'undo-free');
    expect(litres(el, 'dst_dodhi').value).toBe('12');
    expect(el.querySelector('[data-role="litres-dst_free"]')).toBeNull();
  });

  it('is offered quietly on any other day, and says when the date is only expected', async () => {
    const { el } = await renderSheet(freeApi(null));
    expect(el.querySelector('[data-role="free-milk"]')).toBeNull();
    expect(el.querySelectorAll('[data-role="mark-free"]').length).toBe(1);
    TestBed.resetTestingModule();
    const expected = (await renderSheet(freeApi('expected'))).el;
    expect(words(expected.querySelector('[data-role="free-milk"]'))).toContain('not confirmed');
    expect(expected.querySelectorAll('[data-role="mark-free"]').length).toBe(1);
  });

  it('leaves the litres to you when more than one place could have had the free milk', async () => {
    const api = freeApi();
    api.sheet.occasional.push(row({ destination_id: 'dst_other', name: 'Mosque', kind: 'other', billable: false, standing: false, price: null }));
    const { fixture, el } = await renderSheet(api);
    await press(fixture, el, 'mark-free');
    expect(el.querySelector('[data-role="litres-dst_free"]')).toBeNull();
    expect(words(el.querySelector('[data-role="free-milk"]'))).toContain('whoever received it');
  });

  // --- the badge in the header ---------------------------------------------

  const badge = (el: HTMLElement) => el.querySelector('[data-role="status"]') as HTMLElement;
  function typeInto(fixture: { detectChanges(): void }, input: HTMLInputElement, v: string) {
    input.value = v;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }
  const litres = (el: HTMLElement, id: string) =>
    el.querySelector(`[data-role="litres-${id}"]`) as HTMLInputElement;

  it('stops saying Saved once a saved figure is changed, and shows the old one', async () => {
    const { fixture, el } = await renderSheet(savedApi());
    expect(badge(el).textContent).toBe('Saved');
    typeInto(fixture, litres(el, 'dst_dodhi'), '9');
    expect(badge(el).textContent).toBe('1 change not saved: 40 → 9 L');
    expect(badge(el).dataset['state']).toBe('correcting');
    typeInto(fixture, litres(el, 'dst_home'), '2');
    expect(badge(el).textContent).toBe('2 changes not saved');
  });

  it('says Saved again when the saved figure is typed back', async () => {
    const { fixture, el } = await renderSheet(savedApi());
    typeInto(fixture, litres(el, 'dst_dodhi'), '9');
    typeInto(fixture, litres(el, 'dst_dodhi'), '40.0');
    expect(badge(el).textContent).toBe('Saved');
    expect(badge(el).dataset['state']).toBe('saved');
  });

  it('counts a changed name and a removed extra as changes too', async () => {
    const { fixture, el } = await renderSheet(savedApi());
    typeInto(fixture, by(el), 'Nadia');
    expect(badge(el).textContent).toBe('1 change not saved');
    (el.querySelector('[data-role="remove-dst_ali"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(badge(el).textContent).toBe('2 changes not saved');
  });

  it('counts an extra buyer added to a saved session', async () => {
    const api = savedApi();
    api.sheet.occasional[0].existing = null;
    const { fixture, el } = await renderSheet(api);
    expect(badge(el).textContent).toBe('Saved');
    (el.querySelector('[data-role="add-dst_ali"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(badge(el).textContent).toBe('1 change not saved');
  });

  it('keeps Not saved yet and Partly saved for sheets that were never finished', async () => {
    const fresh = await renderSheet(new FakeApi());
    typeInto(fresh.fixture, litres(fresh.el, 'dst_dodhi'), '9');
    expect(badge(fresh.el).textContent).toBe('Not saved yet');
    TestBed.resetTestingModule();
    const api = savedApi();
    api.sheet.standing[1].existing = null;
    const part = await renderSheet(api);
    typeInto(part.fixture, litres(part.el, 'dst_home'), '2');
    expect(badge(part.el).textContent).toBe('Partly saved');
  });

  it('shows the rate a saved row was sold at, not the one agreed since', async () => {
    const api = savedApi();
    api.sheet.standing[0].price!.price_minor = 760_000;
    const { el } = await renderSheet(api);
    expect(el.querySelector('[data-row="dst_dodhi"] [data-role="rate"]')!.textContent).toContain('Rs 7,000.00 / 40 L');
    expect(el.querySelector('[data-role="amount-dst_dodhi"]')!.textContent).toContain('Rs 7,000.00');
  });

  it('says production is a LOWER BOUND when something was not weighed, without alarming', async () => {
    const api = new FakeApi();
    api.sheet.produced = {
      measured_litres: 14, measured: 2, not_measured: 1, not_milked: 0, expected: 3, recorded: 3,
    };
    const { el } = await renderSheet(api);
    const note = el.querySelector('[data-role="produced-note"]')!;
    expect(note.textContent).toContain('lower bound');
    expect(note.textContent).toContain('1 milked but not weighed');
    // Tone matters as much as content here: this fires for months on a farm
    // that is still learning to weigh, and an alarm would be trained away.
    expect(note.className).not.toContain('red');
  });

  it('says nothing about production when nothing is missing', async () => {
    const { el } = await renderSheet(new FakeApi());
    expect(el.querySelector('[data-role="produced-note"]')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The buyers screen
// ---------------------------------------------------------------------------

class FakeDestApi {
  rows = [
    {
      id: 'dst_dodhi', name: 'Bashir', kind: 'dodhi' as const, billable: true, standing: true,
      standing_session: null as 'morning' | 'evening' | null,
      contact: null, started_on: '2026-01-01', ended_on: null, note: null,
      recorded_by: 'a', recorded_at: 't', active: true,
      price: {
        id: 'prc_1', destination_id: 'dst_dodhi', effective_from: '2026-01-01',
        price_minor: 700_000, price_unit_litres: 40, recorded_by: 'a', recorded_at: 't', note: null,
      },
    },
  ];
  saved: unknown = null;
  owed = { total_minor: 0, buyers: 0, credit_minor: 0 };
  list() { return Promise.resolve({items: structuredClone(this.rows),owed:this.owed,page:1,pageSize:25,totalItems:this.rows.length,totalPages:1,sort:'identifier',direction:'asc'}); }
  destinations(): Promise<unknown[]> {
    return Promise.resolve(structuredClone(this.rows));
  }
  updateDestination(id: string, body: unknown): Promise<unknown> {
    this.saved = { id, body };
    return Promise.resolve({ ...this.rows[0], ...(body as object) });
  }
  setPrice(_id: string, body: unknown): Promise<unknown> {
    this.saved = body;
    return Promise.resolve(body);
  }
  addDestination(body: unknown): Promise<unknown> {
    this.saved = body;
    return Promise.resolve({ ...(body as object), id: 'dst_new', billable: true, name: 'X' });
  }
}

async function renderBuyers(api: FakeDestApi) {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      { provide: RegistryApi, useValue: api },
    ],
  });
  TestBed.inject(Session).set('direct_entry', 'adnan');
  const fixture = TestBed.createComponent(DestinationsList);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('DestinationsList', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows the rate in the farm’s unit, with the per-litre figure only as a check', async () => {
    const { el } = await renderBuyers(new FakeDestApi());
    const rate = el.querySelector('[data-role="rate-dst_dodhi"]')!.textContent!;
    expect(rate).toContain('Rs 7,000.00 / 40 L');
    expect(rate).toContain('Rs 175.00 per litre');
  });

  it('says whether a destination is on every sheet, in words', async () => {
    const { el } = await renderBuyers(new FakeDestApi());
    expect(el.querySelector('[data-role="standing-dst_dodhi"]')!.textContent).toContain('Every session');
  });

  it('adds the per-litre rate only when the agreed lot is not one litre', async () => {
    const api = new FakeDestApi();
    api.rows.push({ ...api.rows[0], id: 'dst_ali', name: 'Ali', price: { ...api.rows[0].price, price_unit_litres: 1 } } as never);
    const { el } = await renderBuyers(api);
    expect(el.querySelector('[data-role="rate-dst_dodhi"]')!.textContent).toContain('per litre');
    expect(el.querySelector('[data-role="rate-dst_ali"]')!.textContent).not.toContain('per litre');
  });

  it('leads with the total owed across every buyer', async () => {
    const api = new FakeDestApi();
    api.owed = { total_minor: 5_878_500, buyers: 2, credit_minor: 0 };
    const { el } = await renderBuyers(api);
    const total = el.querySelector('[data-role="owed-total"]')!.textContent!.replace(/\s+/g, ' ');
    expect(total).toContain('Rs 58,785.00 owed to you by 2 buyers');
    expect(total).not.toContain('credit');
  });

  it('states credit beside the total instead of taking it off', async () => {
    const api = new FakeDestApi();
    api.owed = { total_minor: 100_000, buyers: 1, credit_minor: 30_000 };
    const { el } = await renderBuyers(api);
    const total = el.querySelector('[data-role="owed-total"]')!.textContent!.replace(/\s+/g, ' ');
    expect(total).toContain('Rs 1,000.00 owed to you by 1 buyer');
    expect(total).toContain('Rs 300.00 paid in advance');
  });

  it('says nobody owes anything rather than showing a zero', async () => {
    const { el } = await renderBuyers(new FakeDestApi());
    expect(el.querySelector('[data-role="owed-total"]')!.textContent).toContain('Nobody owes you anything');
  });

  it('shows when each buyer last paid, and "never" for one who has not', async () => {
    const api = new FakeDestApi();
    const row = api.rows[0] as (typeof api.rows)[0] & { last_paid_on?: string | null };
    row.last_paid_on = '2025-02-10';
    api.rows.push({ ...api.rows[0], id: 'dst_ali', name: 'Ali', last_paid_on: null } as never,
      { ...api.rows[0], id: 'dst_home', name: 'Home', billable: false, last_paid_on: null } as never);
    const { el } = await renderBuyers(api);
    // "Last paid" is drawn on a phone only, where the table has no headings.
    const paid = (id: string) => el.querySelector(`[data-role="paid-${id}"]`)!.textContent!.replace('Last paid', '').trim();
    expect(paid('dst_dodhi')).toBe('10 Feb 2025');
    expect(paid('dst_ali')).toBe('never');
    // The house is not billed: "never paid" would accuse the kitchen.
    expect(paid('dst_home')).toBe('–');
  });

  const chip = (root: Element, label: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!;

  it('names the one session a buyer is expected in', async () => {
    const api = new FakeDestApi();
    api.rows[0].standing_session = 'morning';
    const { el } = await renderBuyers(api);
    const cell = el.querySelector('[data-role="standing-dst_dodhi"]')!.textContent!;
    expect(cell).toContain('Morning only');
    expect(cell).not.toContain('Every session');
  });

  it.each([
    ['Every session', true, null],
    ['Morning only', true, 'morning'],
    ['Evening only', true, 'evening'],
    ['Only when they come', false, null],
  ])('adds a buyer as "%s"', async (label, standing, standing_session) => {
    const api = new FakeDestApi();
    const { fixture, el } = await renderBuyers(api);
    (el.querySelector('[data-role="add-open"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const form = el.querySelector('[data-role="add-form"]') as HTMLFormElement;
    const name = form.querySelector('[data-role="name"]') as HTMLInputElement;
    name.value = 'Imran';
    name.dispatchEvent(new Event('input'));
    chip(form, label).click();
    fixture.detectChanges();
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    expect(api.saved).toMatchObject({ name: 'Imran', standing, standing_session });
  });

  it('changes the sheet setting of an existing buyer, starting from what it is now', async () => {
    const api = new FakeDestApi();
    api.rows[0].standing_session = 'morning';
    const { fixture, el } = await renderBuyers(api);
    (el.querySelector('[data-role="sheet-dst_dodhi"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    const form = el.querySelector('[data-role="sheet-form"]') as HTMLFormElement;
    expect(form.textContent).toContain('Bashir');
    expect(chip(form, 'Morning only').getAttribute('aria-checked')).toBe('true');
    const submit = form.querySelector('[data-role="sheet-submit"]') as HTMLButtonElement;
    expect(submit.getAttribute('aria-disabled')).toBe('true');

    chip(form, 'Evening only').click();
    fixture.detectChanges();
    expect(submit.getAttribute('aria-disabled')).toBeNull();
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.saved).toEqual({
      id: 'dst_dodhi',
      body: { standing: true, standing_session: 'evening', recorded_by: 'adnan' },
    });
    expect(el.querySelector('[data-role="sheet-form"]')).toBeNull();
  });

  it('PREVIEWS the rate it understood before it will accept it', async () => {
    // The parse-then-show-back contract. This line is what stands between a
    // mistyped lot size and a rate agreed at forty times the intended price.
    const { fixture, el } = await renderBuyers(new FakeDestApi());
    (el.querySelector('[data-role="price-dst_dodhi"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const amount = el.querySelector('[data-role="price-amount"]') as HTMLInputElement;
    amount.value = '7200';
    amount.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const preview = el.querySelector('[data-role="price-preview"]')!.textContent!;
    expect(preview).toContain('Rs 7,200.00 / 40 L');
    expect(preview).toContain('Rs 180.00 per litre');
  });

  it('refuses to submit a rate it could not parse', async () => {
    const { fixture, el } = await renderBuyers(new FakeDestApi());
    (el.querySelector('[data-role="price-dst_dodhi"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const unit = el.querySelector('[data-role="price-unit"]') as HTMLInputElement;
    unit.value = '0';
    unit.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(el.querySelector('[data-role="price-preview"]')!.textContent).toContain(
      'Enter an amount',
    );
    expect((el.querySelector('[data-role="price-submit"]') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
  });

  it('sends the lot size as its own number, not folded into the rate', async () => {
    const api = new FakeDestApi();
    const { fixture, el } = await renderBuyers(api);
    (el.querySelector('[data-role="price-dst_dodhi"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const amount = el.querySelector('[data-role="price-amount"]') as HTMLInputElement;
    amount.value = '7200';
    amount.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (el.querySelector('[data-role="price-form"]') as HTMLFormElement).dispatchEvent(
      new Event('submit'),
    );
    await fixture.whenStable();

    const saved = api.saved as { price_minor: number; price_unit_litres: number };
    expect(saved.price_minor).toBe(720_000);
    expect(saved.price_unit_litres).toBe(40);
  });

  it('says out loud that home milk is never billed', async () => {
    const { fixture, el } = await renderBuyers(new FakeDestApi());
    // Adding is opened on purpose now; the form no longer fills the page.
    (el.querySelector('[data-role="add-open"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const homeChip = [...el.querySelectorAll('button')].find(
      (b) => b.textContent?.includes('Home (kept)'),
    )!;
    homeChip.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-role="home-note"]')!.textContent).toContain('never billed');
  });
});

describe('Dispatch pagination', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('keeps first-page drafts and sends all standing rows from the final page', async () => {
    const api=new FakeApi();api.sheet.standing=Array.from({length:30},(_,i)=>row({destination_id:`D${i}`,name:`Buyer ${i}`}));api.sheet.occasional=[];
    const {fixture,el}=await renderSheet(api);const screen=fixture.componentInstance as any;
    for(let i=0;i<25;i++){const input=el.querySelector(`[data-role="litres-D${i}"]`) as HTMLInputElement;input.value='1';input.dispatchEvent(new Event('input'));}
    fixture.detectChanges();const next=Array.from(el.querySelectorAll('app-pagination button')).find(b=>b.textContent?.trim()==='Next') as HTMLButtonElement;next.click();fixture.detectChanges();expect(api.saved).toBeNull();
    for(let i=25;i<30;i++){const input=el.querySelector(`[data-role="litres-D${i}"]`) as HTMLInputElement;input.value='2';input.dispatchEvent(new Event('input'));}
    fixture.detectChanges();screen.tablePage.set(1);fixture.detectChanges();expect((el.querySelector('[data-role="litres-D0"]') as HTMLInputElement).value).toBe('1');screen.tablePage.set(2);fixture.detectChanges();
    await screen.onSubmit(new Event('submit'));expect((api.saved?.['entries'] as unknown[]).length).toBe(30);
  });
});

describe('visible field refusals', () => {
  for (const field of ['entries', 'occurred_on', 'session', 'litres', 'destination_id']) {
    it(`shows dispatch refusal for ${field}`, async () => {
      const { fixture, el } = await renderSheet(new FakeApi());
      (fixture.componentInstance as any).state.error.set(new ApiError({ error: 'refused', field, message: `Refused ${field}` }, true));
      await fixture.whenStable();
      expect(el.textContent).toContain(`Refused ${field}`);
    });
  }
  for (const field of ['name', 'kind', 'started_on', 'billable', 'price_minor', 'price_unit_litres', 'effective_from']) {
    it(`shows buyer refusal for ${field}`, async () => {
      const { fixture, el } = await renderBuyers(new FakeDestApi());
      const price = ['price_minor', 'price_unit_litres', 'effective_from'].includes(field);
      if (price) { (el.querySelector('[data-role="price-dst_dodhi"]') as HTMLButtonElement).click(); await fixture.whenStable(); }
      const c = fixture.componentInstance as any;
      (price ? c.priceState : c.addState).error.set(new ApiError({ error: 'refused', field, message: `Refused ${field}` }, true));
      await fixture.whenStable();
      expect(el.textContent).toContain(`Refused ${field}`);
    });
  }
});

it('shows an empty paged search even when the full buyer collection is populated', async () => {
  const api = new FakeDestApi();
  vi.spyOn(api, 'list').mockResolvedValue({ items: [], owed: api.owed, page: 1, pageSize: 25, totalItems: 0, totalPages: 0, sort: 'identifier', direction: 'asc' });
  const { el } = await renderBuyers(api);
  expect(el.querySelector('table')).toBeNull();
  expect(el.querySelector('[data-role="empty"]')).not.toBeNull();
});
