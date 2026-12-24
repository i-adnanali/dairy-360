import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import type { Type } from '@angular/core';
import { provideRouter } from '@angular/router';

import { PayrollRunScreen, monthBounds } from "./payroll-run/payroll-run";
import { PeopleList } from "./people-list/people-list";
import { PersonDetail } from "./person-detail/person-detail";
import { RegistryApi, ApiError } from './api';
import { Session } from './session';
import { formatPeriodRate } from './money';
import { farmToday } from './today';
import type { PayrollRun, PayrollRunRow, WageBalanceRow, WageStatement } from './types';

// ---------------------------------------------------------------------------
// money -- a package rate is two values, and is never converted
// ---------------------------------------------------------------------------

describe('formatPeriodRate', () => {
  it('AGREES WITH THE SERVER and prints the agreement, not a conversion', () => {
    // server/src/registry/money.ts asserts these exact strings. Two
    // implementations exist because the run needs a total before the server has
    // seen one; this is the spec that pins them together.
    expect(formatPeriodRate(2_500_000, 'month')).toBe('Rs 25,000.00 / month');
    expect(formatPeriodRate(120_000, 'day')).toBe('Rs 1,200.00 / day');
  });

  it('never renders a monthly salary as a per-day figure', () => {
    // Nobody is paid "Rs 833.33 a day", and the statement is shown to the
    // person it is about.
    expect(formatPeriodRate(2_500_000, 'month')).not.toContain('833');
  });
});

describe('monthBounds', () => {
  it('is farm-local arithmetic with no clock in it', () => {
    expect(monthBounds('2026-09-07')).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    expect(monthBounds('2026-02-14')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    // A leap February, because getting this wrong silently shortens a run.
    expect(monthBounds('2028-02-14')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthBounds('2026-12-31')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

const runRow = (identifier: string, over: Partial<PayrollRunRow> = {}): PayrollRunRow => ({
  engagement: {
    id: `eng_${identifier}`,
    person_id: `per_${identifier}`,
    kind: 'permanent',
    role: 'milker',
    started_on: '2026-01-01',
    ended_on: null,
    end_reason: null,
    note: null,
    recorded_by: 'a',
    recorded_at: 't',
  },
  person: {
    id: `per_${identifier}`,
    identifier,
    name: identifier,
    contact: null,
    note: null,
    recorded_by: 'a',
    recorded_at: 't',
  },
  term: {
    id: `trm_${identifier}`,
    engagement_id: `eng_${identifier}`,
    effective_from: '2026-01-01',
    cash_minor: 2_500_000,
    cash_period: 'month',
    cash_except_month: null,
    recorded_by: 'a',
    recorded_at: 't',
    note: null,
  },
  benefits: [],
  suggested_minor: 2_500_000,
  existing: null,
  milk: null,
  ...over,
});

const RUN: PayrollRun = {
  from_on: '2026-09-01',
  to_on: '2026-09-30',
  permanent: [
    runRow('imran', {
      benefits: [
        {
          id: 'b1',
          term_id: 'trm_imran',
          kind: 'milk',
          quantity: 2,
          unit: 'L',
          period: 'day',
          month: null,
          except_month: null,
          note: null,
        },
        {
          id: 'b2',
          term_id: 'trm_imran',
          kind: 'accommodation',
          quantity: null,
          unit: null,
          period: null,
          month: null,
          except_month: null,
          note: null,
        },
      ],
      milk: {
        allowance_per_day: 2,
        allowance_period: 'day',
        taken_litres: 74,
        expected_litres: 60,
        through_on: '2026-09-30',
        partial: false,
      },
    }),
    runRow('abdul', { suggested_minor: 2_000_000 }),
  ],
  daily: [],
  daily_candidates: [
    runRow('rashid', {
      engagement: {
        id: 'eng_rashid',
        person_id: 'per_rashid',
        kind: 'daily',
        role: null,
        started_on: '2026-01-01',
        ended_on: null,
        end_reason: null,
        note: null,
        recorded_by: 'a',
        recorded_at: 't',
      },
      suggested_minor: 120_000,
    }),
  ],
  through_on: '2026-09-30',
  answered: 0,
  outstanding: 2,
  total_minor: 0,
};

class FakeApi {
  run: PayrollRun = structuredClone(RUN);
  saved: Record<string, unknown> | null = null;
  peopleRows: WageBalanceRow[] = [];
  statement: WageStatement | null = null;
  addedPerson: Record<string, unknown> | null = null;
  payment: Record<string, unknown> | null = null;

  identifierValues() {
    return Promise.resolve({ observed_by: ['imran'], acquired_from: [], sire_ref: [] });
  }
  payrollRun(): Promise<PayrollRun> {
    return Promise.resolve(structuredClone(this.run));
  }
  saveRun(body: Record<string, unknown>): Promise<unknown> {
    this.saved = body;
    return Promise.resolve({
      from_on: '2026-09-01',
      to_on: '2026-09-30',
      written: 2,
      updated: 0,
      total_minor: 4_500_000,
    });
  }
  list() {
    return Promise.resolve({
      items: structuredClone(this.peopleRows),
      page: 1,
      pageSize: 25,
      totalItems: this.peopleRows.length,
      totalPages: 1,
      sort: 'identifier',
      direction: 'asc',
    });
  }
  people(): Promise<WageBalanceRow[]> {
    return Promise.resolve(structuredClone(this.peopleRows));
  }
  person(): Promise<WageStatement> {
    return Promise.resolve(structuredClone(this.statement as WageStatement));
  }
  addPerson(body: Record<string, unknown>): Promise<unknown> {
    this.addedPerson = body;
    return Promise.resolve({ id: 'per_new', identifier: String(body['identifier']) });
  }
  addEngagement(): Promise<unknown> {
    return Promise.resolve({ id: 'eng_new' });
  }
  recordWagePayment(body: Record<string, unknown>): Promise<unknown> {
    this.payment = body;
    return Promise.resolve({ id: 'wpy_1', amount_minor: 1, method: 'cash' });
  }
  updateEngagement(): Promise<unknown> {
    return Promise.resolve({ id: 'eng_1' });
  }
}

function asApi(fake: FakeApi): RegistryApi {
  return fake as unknown as RegistryApi;
}

async function render<T>(component: Type<T>, api: FakeApi, inputs?: Record<string, unknown>) {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      { provide: RegistryApi, useValue: asApi(api) },
    ],
  });
  TestBed.inject(Session).set('direct_entry', 'adnan');
  const fixture = TestBed.createComponent(component);
  if (inputs) for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('PayrollRunScreen', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    // Spec files share one window, and jsdom has no scrollIntoView of its own. A stub
    // left on HTMLElement hides one that a later file puts on Element.
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  });

  it('retains raw page-one wages and focuses the first unanswered wage across 101 rows', async () => {
    HTMLElement.prototype.scrollIntoView = vi.fn();
    const api = new FakeApi();
    api.run.permanent = Array.from({ length: 101 }, (_, i) => runRow('person-' + i));
    api.run.permanent[75].suggested_minor = null;
    const { fixture, el } = await render(PayrollRunScreen, api);
    const c = fixture.componentInstance as any;
    const input = el.querySelector<HTMLInputElement>('[data-role="amount-person-0"]')!;
    input.value = '00123.00'; input.dispatchEvent(new Event('input')); fixture.detectChanges();
    c.showUnanswered(); fixture.detectChanges();
    await new Promise(r => setTimeout(r, 0));
    expect(c.tablePage()).toBe(4);
    expect(document.activeElement?.getAttribute('data-role')).toBe('amount-person-75');
    expect(c.answeredCount()).toBe(100);
    c.tablePage.set(1); fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('[data-role="amount-person-0"]')!.value).toBe('00123.00');
    expect(el.querySelectorAll('[data-role="amount-person-0"]')).toHaveLength(1);
  });

  it('PRE-FILLS from the agreement and leaves the field editable', async () => {
    // The pre-filled figure is a DEFAULT. A month with leave is settled by
    // conversation, and a field that looks read-only is how it gets paid in
    // full by reflex.
    const { el } = await render(PayrollRunScreen, new FakeApi());
    const input = el.querySelector<HTMLInputElement>('[data-role="amount-imran"]')!;
    expect(input.value).toBe('25000');
    expect(input.disabled).toBe(false);
  });

  it('shows the agreement SEPARATELY from the figure being entered', async () => {
    const { el } = await render(PayrollRunScreen, new FakeApi());
    const agreed = el.querySelectorAll('[data-role="agreement"]')[0];
    expect(agreed.textContent).toContain('Rs 25,000.00 / month');
  });

  it('SPLITS the run: salaried must be answered, dihari must not', async () => {
    const { el } = await render(PayrollRunScreen, new FakeApi());
    expect(el.querySelectorAll('[data-engagement]').length).toBe(2);
    expect(el.querySelector('[data-role="daily"]')!.textContent).toContain('only the days');
    // Nothing in the dihari block is required, so the run is saveable with the
    // salaried rows pre-filled and no dihari at all.
    expect(
      el.querySelector<HTMLButtonElement>('[data-role="save"]')!.getAttribute('aria-disabled'),
    ).toBeNull();
  });

  it('BLOCKS the save when a salaried figure is cleared', async () => {
    const { fixture, el } = await render(PayrollRunScreen, new FakeApi());
    const input = el.querySelector<HTMLInputElement>('[data-role="amount-imran"]')!;
    input.value = '';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(
      el.querySelector<HTMLButtonElement>('[data-role="save"]')!.getAttribute('aria-disabled'),
    ).toBe('true');
    expect(el.querySelector('[data-role="blocked"]')!.textContent).toContain(
      'an omission is not an answer',
    );
  });

  it('disables the field when there is no agreement to pay against', async () => {
    const api = new FakeApi();
    api.run.permanent[0] = runRow('imran', { term: null, suggested_minor: null });
    const { el } = await render(PayrollRunScreen, api);
    expect(el.querySelector<HTMLInputElement>('[data-role="amount-imran"]')!.disabled).toBe(true);
    expect(el.querySelector('[data-role="agreement"]')!.textContent).toContain('no package agreed');
  });

  it('shows the allowance AGAINST what was taken, and flags a difference', async () => {
    const { el } = await render(PayrollRunScreen, new FakeApi());
    const milk = el.querySelector('[data-role="milk"]')!;
    expect(milk.textContent).toContain('60 L due');
    expect(milk.textContent).toContain('74 L taken');
    // A settled month says "due", not "due to date".
    expect(milk.textContent).not.toContain('to date');
  });

  it('says "to date" while the period is still running', async () => {
    // Without this a 2 L/day allowance opened on the 7th reads as a 46 L
    // shortfall consisting of days that have not happened. Found in the harness.
    const api = new FakeApi();
    api.run.through_on = '2026-09-07';
    api.run.permanent[0].milk = {
      allowance_per_day: 2,
      allowance_period: 'day',
      taken_litres: 14,
      expected_litres: 14,
      through_on: '2026-09-07',
      partial: true,
    };
    const { el } = await render(PayrollRunScreen, api);
    const milk = el.querySelector('[data-role="milk"]')!;
    expect(milk.textContent).toContain('14 L due to date');
    expect(milk.textContent).toContain('through 7 Sep 2026');
  });

  it('lists the in-kind package WITHOUT ever totalling it', async () => {
    // A rupee total would need a reference price with no transaction behind it,
    // and the moment one is on screen somebody treats it as money owed.
    const { el } = await render(PayrollRunScreen, new FakeApi());
    const pkg = el.querySelector('[data-role="package"]')!;
    expect(pkg.textContent).toContain('accommodation');
    expect(pkg.textContent).not.toContain('Rs');
  });

  it('re-opens an already-saved run showing the SAVED figure, not the default', async () => {
    // Otherwise re-opening a corrected month would silently offer to overwrite
    // it with the agreement.
    const api = new FakeApi();
    api.run.permanent[0].existing = {
      id: 'wag_1',
      engagement_id: 'eng_imran',
      kind: 'wage',
      from_on: '2026-09-01',
      to_on: '2026-09-30',
      amount_minor: 2_200_000,
      observed_by: null,
      recorded_by: 'a',
      recorded_at: 't',
      source_form: 'direct_entry',
      note: 'four days leave',
    };
    const { el } = await render(PayrollRunScreen, api);
    expect(el.querySelector<HTMLInputElement>('[data-role="amount-imran"]')!.value).toBe('22000');
    expect(el.querySelector('[data-role="already-saved"]')!.textContent).toContain('Rs 22,000.00');
  });

  function savedRunApi(observed_by: string | null = 'guard') {
    const api = new FakeApi();
    for (const row of api.run.permanent) {
      row.existing = {
        id: 'wag_' + row.engagement.id, engagement_id: row.engagement.id, kind: 'wage',
        from_on: '2026-09-01', to_on: '2026-09-30', amount_minor: 2_200_000, observed_by,
        recorded_by: 'a', recorded_at: 't', source_form: 'direct_entry', note: null,
      };
    }
    return api;
  }

  it('shows who paid out a saved run, and sends the name back', async () => {
    const api = savedRunApi();
    const { el } = await render(PayrollRunScreen, api);
    expect(el.querySelector<HTMLInputElement>('[data-role="observed_by"]')!.value).toBe('guard');
    el.querySelector<HTMLButtonElement>('[data-role="save"]')!.click();
    await Promise.resolve();
    const entries = api.saved!['entries'] as { observed_by?: string }[];
    expect(entries.map((e) => e.observed_by)).toEqual(['guard', 'guard']);
  });

  it('asks before moving the dates of wages already saved, and then says so to the server', async () => {
    const api = savedRunApi();
    const message = 'imran already has a wage for 2026-09-01 to 2026-09-30.';
    const accept = api.saveRun.bind(api);
    api.saveRun = () =>
      Promise.reject(new ApiError({ error: 'wage_period_dates_change', field: 'entries', message }, true));
    const { fixture, el } = await render(PayrollRunScreen, api);
    el.querySelector<HTMLButtonElement>('[data-role="save"]')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('[data-role="entries-error"]')!.textContent).toContain(message);
    expect(el.querySelector('[data-role="save-error"]')).toBeNull();

    api.saveRun = accept;
    el.querySelector<HTMLButtonElement>('[data-role="change-dates"]')!.click();
    await fixture.whenStable();
    expect(api.saved!['allow_period_change']).toBe(true);
  });

  it('totals from what is TYPED, so the footer moves as the operator edits', async () => {
    const { fixture, el } = await render(PayrollRunScreen, new FakeApi());
    expect(el.querySelector('[data-role="total"]')!.textContent).toContain('Rs 45,000.00');
    const input = el.querySelector<HTMLInputElement>('[data-role="amount-imran"]')!;
    input.value = '22000';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelector('[data-role="total"]')!.textContent).toContain('Rs 42,000.00');
  });

  it('posts paisa, not rupees', async () => {
    const api = new FakeApi();
    const { el } = await render(PayrollRunScreen, api);
    el.querySelector<HTMLButtonElement>('[data-role="save"]')!.click();
    await Promise.resolve();
    const entries = api.saved!['entries'] as { amount_minor: number }[];
    expect(entries[0].amount_minor).toBe(2_500_000);
    expect(entries.length).toBe(2);
  });

  it('does not silently omit a partially entered daily wage', async () => {
    const api = new FakeApi();
    const { fixture, el } = await render(PayrollRunScreen, api);
    el.querySelector<HTMLButtonElement>('[data-role="add-day"]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-role="save"]')!.click();
    await Promise.resolve();
    expect(api.saved).toBeNull();
    expect(el.querySelector('[data-role="blocked"]')!.textContent).toContain(
      'incomplete daily wage',
    );
  });

  it('offers today for a new dihari day while the month is still running', async () => {
    // The page opens on the current month, whose last day has usually not come.
    const { fixture, el } = await render(PayrollRunScreen, new FakeApi());
    el.querySelector<HTMLButtonElement>('[data-role="add-day"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('[data-role="dihari-draft"] input[type="date"]')!.value).toBe(farmToday());
  });

  it('sends a dihari day with its OWN date, not the run range', async () => {
    const api = new FakeApi();
    const { fixture, el } = await render(PayrollRunScreen, api);
    el.querySelector<HTMLButtonElement>('[data-role="add-day"]')!.click();
    fixture.detectChanges();

    const draft = el.querySelector('[data-role="dihari-draft"]')!;
    const who = draft.querySelector('select')!;
    who.value = 'eng_rashid';
    who.dispatchEvent(new Event('change'));
    const day = draft.querySelector<HTMLInputElement>('input[type="date"]')!;
    day.value = '2026-09-14';
    day.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    el.querySelector<HTMLButtonElement>('[data-role="save"]')!.click();
    await Promise.resolve();
    const entries = api.saved!['entries'] as Record<string, unknown>[];
    const dihari = entries.find((e) => e['engagement_id'] === 'eng_rashid')!;
    expect(dihari['from_on']).toBe('2026-09-14');
    expect(dihari['amount_minor']).toBe(120_000);
  });
});

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

describe('PeopleList', () => {
  afterEach(() => TestBed.resetTestingModule());

  const balance = (over: Partial<WageBalanceRow>): WageBalanceRow => ({
    person_id: 'per_1',
    identifier: 'imran',
    name: 'Imran',
    engaged: true,
    balance_minor: 0,
    last_period_on: null,
    last_payment_on: null,
    ...over,
  });

  it('SHOWS somebody with no open stint rather than hiding them', async () => {
    // Unlike the buyers list, which excludes home. Somebody who has left may
    // still be owed a final payment.
    const api = new FakeApi();
    api.peopleRows = [balance({ engaged: false, balance_minor: 500_000 })];
    const { el } = await render(PeopleList, api);
    const row = el.querySelector('tr[data-engaged="false"]')!;
    expect(row).toBeTruthy();
    expect(row.querySelector('[data-role="not-engaged"]')!.textContent).toContain('no open stint');
  });

  it('says "in advance" instead of showing a minus sign', async () => {
    const api = new FakeApi();
    api.peopleRows = [balance({ balance_minor: -800_000 })];
    const { el } = await render(PeopleList, api);
    const owed = el.querySelector('[data-role="balance"]')!;
    expect(owed.textContent).toContain('Rs 8,000.00 in advance');
    expect(owed.textContent).not.toContain('-Rs');
  });

  it('warns that the identifier cannot be changed, on the one form that sets it', async () => {
    const api = new FakeApi();
    api.peopleRows = [balance({})];
    const { fixture, el } = await render(PeopleList, api);
    // People exist, so the form starts closed and opens from the header button.
    expect(el.querySelector('[data-role="add-person"]')).toBeNull();
    expect(el.querySelector('[data-role="people-table"]')).toBeTruthy();
    el.querySelector<HTMLButtonElement>('[data-role="show-add-person"]')!.click();
    fixture.detectChanges();
    // While a form is open the list steps aside; Cancel brings it back.
    expect(el.querySelector('[data-role="people-table"]')).toBeNull();
    const form = el.querySelector('[data-role="add-person"]')!;
    expect(form.textContent?.toLowerCase()).toContain('cannot be changed later');
    expect(form.textContent).toContain('Permanent and unique');
    el.querySelector<HTMLButtonElement>('[data-role="cancel-add-person"]')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('[data-role="people-table"]')).toBeTruthy();
  });

  it('opens the forms on demand: add-person first on an empty farm, then the stint for that person', async () => {
    const api = new FakeApi();
    const { fixture, el } = await render(PeopleList, api);
    // Nobody on file: adding a person is the only useful action, so it is open.
    expect(el.querySelector('[data-role="add-person"]')).toBeTruthy();
    expect(el.querySelector('[data-role="add-engagement"]')).toBeNull();
    // Cancel closes it and discards what was typed.
    const input = el.querySelector<HTMLInputElement>('input[name="identifier"]')!;
    input.value = 'nawaz';
    input.dispatchEvent(new Event('input'));
    el.querySelector<HTMLButtonElement>('[data-role="cancel-add-person"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-role="add-person"]')).toBeNull();
    el.querySelector<HTMLButtonElement>('[data-role="show-add-person"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('input[name="identifier"]')!.value).toBe('');
    // A saved person leads straight into opening their stint.
    const again = el.querySelector<HTMLInputElement>('input[name="identifier"]')!;
    again.value = 'nawaz';
    again.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    api.peopleRows = [balance({ person_id: 'per_new', identifier: 'nawaz' })];
    (el.querySelector('[data-role="add-person"]') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('[data-role="add-person"]')).toBeNull();
    expect(el.querySelector('[data-role="add-engagement"]')).toBeTruthy();
    expect((fixture.componentInstance as any).engagePerson()).toBe('per_new');
  });

  it('trims the identifier and omits an empty display name', async () => {
    const api = new FakeApi();
    api.peopleRows = [balance({})];
    const { fixture, el } = await render(PeopleList, api);
    el.querySelector<HTMLButtonElement>('[data-role="show-add-person"]')!.click();
    fixture.detectChanges();
    const input = el.querySelector<HTMLInputElement>('input[name="identifier"]')!;
    input.value = '  nawaz  ';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (el.querySelector('[data-role="add-person"]') as HTMLFormElement).dispatchEvent(
      new Event('submit'),
    );
    await Promise.resolve();
    expect(api.addedPerson!['identifier']).toBe('nawaz');
    expect(api.addedPerson!['name']).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The statement
// ---------------------------------------------------------------------------

describe('PersonDetail', () => {
  afterEach(() => TestBed.resetTestingModule());

  const STATEMENT: WageStatement = {
    person_id: 'per_imran',
    identifier: 'imran',
    name: 'Imran',
    as_of: '2026-09-07',
    engagements: [
      {
        id: 'eng_1',
        person_id: 'per_imran',
        kind: 'permanent',
        role: 'milker',
        started_on: '2026-01-01',
        ended_on: null,
        end_reason: null,
        note: null,
        recorded_by: 'a',
        recorded_at: 't',
      },
    ],
    packages: [
      {
        engagement_id: 'eng_1',
        terms: [],
        current: {
          term: {
            id: 'trm_1',
            engagement_id: 'eng_1',
            effective_from: '2026-01-01',
            cash_minor: 2_500_000,
            cash_period: 'month',
            cash_except_month: null,
            recorded_by: 'a',
            recorded_at: 't',
            note: null,
          },
          benefits: [
            {
              id: 'b1',
              term_id: 'trm_1',
              kind: 'milk',
              quantity: 2,
              unit: 'L',
              period: 'day',
              month: null,
              except_month: null,
              note: null,
            },
            {
              id: 'b2',
              term_id: 'trm_1',
              kind: 'flour',
              quantity: 20,
              unit: 'kg',
              period: 'month',
              month: null,
              except_month: null,
              note: null,
            },
            {
              id: 'b3',
              term_id: 'trm_1',
              kind: 'accommodation',
              quantity: null,
              unit: null,
              period: null,
              month: null,
              except_month: null,
              note: null,
            },
          ],
        },
      },
    ],
    months: [
      {
        month: '2026-08',
        earned_minor: 2_500_000,
        paid_minor: 1_500_000,
        closing_minor: 1_000_000,
        periods: [
          {
            id: 'wag_1',
            engagement_id: 'eng_1',
            kind: 'wage',
            from_on: '2026-08-01',
            to_on: '2026-08-31',
            amount_minor: 2_500_000,
            observed_by: null,
            recorded_by: 'a',
            recorded_at: 't',
            source_form: 'direct_entry',
            note: null,
          },
        ],
        payments: [
          {
            id: 'wpy_1',
            person_id: 'per_imran',
            occurred_on: '2026-09-02',
            amount_minor: 1_500_000,
            method: 'cash',
            reference: null,
            observed_by: null,
            recorded_by: 'a',
            recorded_at: 't',
            note: null,
          },
        ],
      },
    ],
    earned_minor: 2_500_000,
    paid_minor: 1_500_000,
    balance_minor: 1_000_000,
  };

  it('prints the package as its LINES and never as one number', async () => {
    const api = new FakeApi();
    api.statement = structuredClone(STATEMENT);
    const { el } = await render(PersonDetail, api, { id: 'per_imran' });
    const pkg = el.querySelector('[data-role="package-eng_1"]')!;
    expect(pkg.textContent).toContain('Rs 25,000.00 / month');
    expect(pkg.textContent).toContain('2 L milk / day');
    expect(pkg.textContent).toContain('20 kg flour / month');
    expect(pkg.textContent).toContain('accommodation');
    // One rupee figure only -- the cash. No total, because valuing the in-kind
    // lines needs a reference price with no transaction behind it.
    expect(pkg.textContent!.match(/Rs /g)!.length).toBe(1);
  });

  it('groups the statement by month with a running closing balance', async () => {
    const api = new FakeApi();
    api.statement = structuredClone(STATEMENT);
    const { el } = await render(PersonDetail, api, { id: 'per_imran' });
    const month = el.querySelector('[data-month="2026-08"]')!;
    expect(month.textContent).toContain('closing Rs 10,000.00');
    expect(el.querySelector('[data-role="balance"]')!.textContent).toContain('Rs 10,000.00 owed');
  });

  it('says "in advance" for a negative balance here too', async () => {
    const api = new FakeApi();
    api.statement = { ...structuredClone(STATEMENT), balance_minor: -800_000 };
    const { el } = await render(PersonDetail, api, { id: 'per_imran' });
    expect(el.querySelector('[data-role="balance"]')!.textContent).toContain(
      'Rs 8,000.00 in advance',
    );
  });

  it('explains that an adjustment is how a deduction is recorded', async () => {
    const api = new FakeApi();
    api.statement = structuredClone(STATEMENT);
    const { fixture, el } = await render(PersonDetail, api, { id: 'per_imran' });
    // The payment form opens on demand, and the statement steps aside while it is open.
    expect(el.querySelector('[data-role="payment-form"]')).toBeNull();
    expect(el.querySelector('[data-role="months"]')).toBeTruthy();
    el.querySelector<HTMLButtonElement>('[data-role="show-payment"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-role="months"]')).toBeNull();
    expect(el.querySelector('[data-role="adjustment-hint"]')).toBeNull();

    const chips = el.querySelectorAll<HTMLElement>('[data-role="payment-form"] [role="radio"]');
    chips[2].click();
    fixture.detectChanges();
    const hint = el.querySelector('[data-role="adjustment-hint"]')!;
    expect(hint.textContent).toContain('must say why');
    expect(hint.textContent).toContain('above the allowance');
  });

  it('posts a payment in paisa against the routed person', async () => {
    const api = new FakeApi();
    api.statement = structuredClone(STATEMENT);
    const { fixture, el } = await render(PersonDetail, api, { id: 'per_imran' });
    el.querySelector<HTMLButtonElement>('[data-role="show-payment"]')!.click();
    fixture.detectChanges();
    const amount = el.querySelector<HTMLInputElement>('input[name="amount_minor"]')!;
    amount.value = '10000';
    amount.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (el.querySelector('[data-role="payment-form"]') as HTMLFormElement).dispatchEvent(
      new Event('submit'),
    );
    await Promise.resolve();
    expect(api.payment!['amount_minor']).toBe(1_000_000);
    expect(api.payment!['person_id']).toBe('per_imran');
    expect(api.payment!['method']).toBe('cash');
  });

  it('shows why a payment date was refused, beside the date', async () => {
    const api = new FakeApi();
    api.statement = structuredClone(STATEMENT);
    const message = '2030-01-01 has not happened yet.';
    api.recordWagePayment = () =>
      Promise.reject(new ApiError({ error: 'date_in_future', field: 'occurred_on', message }, true));
    const { fixture, el } = await render(PersonDetail, api, { id: 'per_imran' });
    el.querySelector<HTMLButtonElement>('[data-role="show-payment"]')!.click();
    fixture.detectChanges();
    const amount = el.querySelector<HTMLInputElement>('input[name="amount_minor"]')!;
    amount.value = '10000';
    amount.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const form = el.querySelector('[data-role="payment-form"]') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(form.querySelector('input[name="occurred_on"]')!.closest('label')!.textContent).toContain(message);
  });

  it('renders somebody on file with no stint at all', async () => {
    // The vet and whoever sold you an animal belong here, and the screen must
    // not treat that as an empty error state.
    const api = new FakeApi();
    api.statement = {
      ...structuredClone(STATEMENT),
      engagements: [],
      packages: [],
      months: [],
      earned_minor: 0,
      paid_minor: 0,
      balance_minor: 0,
    };
    const { el } = await render(PersonDetail, api, { id: 'per_imran' });
    expect(el.querySelector('[data-role="no-stints"]')!.textContent).toContain('never employed');
    expect(el.querySelector('[data-role="balance"]')!.textContent).toContain('Settled');
  });
});

for (const field of ['from_on', 'to_on']) {
  it(`shows payroll refusal for ${field}`, async () => {
    const { fixture, el } = await render(PayrollRunScreen, new FakeApi());
    (fixture.componentInstance as any).state.error.set(new ApiError({ error: 'refused', field, message: `Refused ${field}` }, true));
    await fixture.whenStable();
    expect(el.textContent).toContain(`Refused ${field}`);
  });
}
it('shows engagement kind refusal for the custom control', async () => {
  const api = new FakeApi();
  api.peopleRows = [{ person_id: 'A', identifier: 'A', name: 'A', engaged: false, balance_minor: 0, last_period_on: null, last_payment_on: null }];
  const { fixture, el } = await render(PeopleList, api);
  // A refusal only ever answers a submit, so the stint form is open when it lands.
  el.querySelector<HTMLButtonElement>('[data-role="show-open-stint"]')!.click();
  (fixture.componentInstance as any).engageState.error.set(new ApiError({ error: 'refused', field: 'kind', message: 'Refused engagement kind' }, true));
  await fixture.whenStable();
  expect(el.textContent).toContain('Refused engagement kind');
});
