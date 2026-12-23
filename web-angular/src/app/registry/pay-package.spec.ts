// The pay package form: what somebody is on, entered on their own page.
//
// Setting a package was possible only through the API, so the People page said
// "record the package next" and no screen could. These specs drive the real
// page and form; only the HTTP client is replaced.

import { provideZonelessChangeDetection } from '@angular/core';
import type { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';

import { ApiError, RegistryApi } from './api';
import { MONTH_NAMES, benefitLabel, dueIn } from './labour-format';
import { PayPackageForm } from './pay-package-form/pay-package-form';
import { PayrollRunScreen } from './payroll-run/payroll-run';
import { PeopleList } from './people-list/people-list';
import { PersonDetail } from './person-detail/person-detail';
import { Session } from './session';
import { farmToday } from './today';
import type { Engagement, PayBenefit, PayTermWithBenefits, WageStatement } from './types';

const engagement = (over: Partial<Engagement> = {}): Engagement => ({
  id: 'eng_1', person_id: 'per_1', kind: 'permanent', role: 'milker', started_on: '2015-11-01',
  ended_on: null, end_reason: null, note: null, recorded_by: 'a', recorded_at: 't', ...over,
});
const benefit = (over: Partial<PayBenefit>): PayBenefit => ({
  id: 'b', term_id: 'trm_1', kind: 'other', quantity: null, unit: null, period: null, note: null, month: null, except_month: null, ...over,
});
const term = (over: Partial<PayTermWithBenefits> = {}): PayTermWithBenefits => ({
  id: 'trm_1', engagement_id: 'eng_1', effective_from: '2026-01-01', cash_minor: 3_000_000,
  cash_period: 'month', cash_except_month: null, recorded_by: 'a', recorded_at: 't', note: null,
  benefits: [
    benefit({ id: 'b1', kind: 'milk', quantity: 1, unit: 'L', period: 'day', note: 'morning' }),
    benefit({ id: 'b2', kind: 'flour', quantity: 1, unit: 'maund', period: 'month', note: 'wheat' }),
  ],
  ...over,
});
const statement = (
  terms: PayTermWithBenefits[], current: PayTermWithBenefits | null = terms[0] ?? null,
  stint = engagement(),
): WageStatement => ({
  person_id: 'per_1', identifier: 'imran', name: 'Imran', as_of: farmToday(), engagements: [stint],
  months: [], earned_minor: 0, paid_minor: 0, balance_minor: 0,
  packages: [{ engagement_id: stint.id, terms, current: { term: current, benefits: current?.benefits ?? [] } }],
});

function fakeApi(s: WageStatement = statement([])) {
  return {
    current: s,
    person: vi.fn(async function (this: { current: WageStatement }) { return structuredClone(this.current); }),
    setTerm: vi.fn(async (_id: string, _body: any, _key: string) => term()),
    correctTerm: vi.fn(async (_id: string, _body: any, _key: string) => term()),
    addEngagement: vi.fn(async () => engagement({ id: 'eng_new' })),
    people: vi.fn(async () => []),
    list: vi.fn(async () => ({ items: [], totalItems: 0, totalPages: 0, page: 1, pageSize: 25 })),
    identifierValues: async () => ({ observed_by: [], acquired_from: [], sire_ref: [] }),
    payrollRun: vi.fn(),
  };
}

async function mount<T>(type: Type<T>, api: any, inputs: Record<string, unknown> = {}, fragment: string | null = null) {
  TestBed.configureTestingModule({ providers: [
    provideZonelessChangeDetection(), provideRouter([]), { provide: RegistryApi, useValue: api },
    ...(fragment ? [{ provide: ActivatedRoute, useValue: { snapshot: { fragment } } }] : []),
  ] });
  TestBed.inject(Session).set('direct_entry', 'Adnan');
  const fixture = TestBed.createComponent(type);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const q = <E extends HTMLElement = HTMLElement>(s: string) => el.querySelector<E>(s);
  const click = async (role: string) => { q(`[data-role="${role}"]`)!.click(); await fixture.whenStable(); };
  const type_ = async (selector: string, value: string) => {
    const input = q<HTMLInputElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input'));
    await fixture.whenStable();
  };
  const submit = async () => { q('[data-role="package-form"]')!.dispatchEvent(new Event('submit')); await fixture.whenStable(); };
  return { fixture, el, q, click, type: type_, submit };
}
const line = (n: number, field: string) => `[data-line="${n}"] [name="${field}"]`;

afterEach(() => TestBed.resetTestingModule());

describe('benefitLabel', () => {
  it('names wheat as wheat although it is stored under the shared flour kind', () => {
    expect(benefitLabel(benefit({ kind: 'flour', quantity: 1, unit: 'maund', period: 'month', note: 'wheat' }))).toBe('1 maund wheat / month');
    expect(benefitLabel(benefit({ kind: 'flour', quantity: 20, unit: 'kg', period: 'month' }))).toBe('20 kg flour / month');
  });
  it('keeps what an "other" amount is, instead of printing "other"', () => {
    expect(benefitLabel(benefit({ quantity: 5, unit: 'kg', period: 'month', note: 'ghee' }))).toBe('5 kg ghee / month');
    expect(benefitLabel(benefit({ note: 'medical care' }))).toBe('medical care');
  });
  it('says which month a yearly line falls in', () => {
    expect(benefitLabel(benefit({ quantity: 5, unit: 'kg', period: 'year', month: 7, note: 'ghee' }))).toBe('5 kg ghee, every July');
    expect(benefitLabel(benefit({ kind: 'flour', quantity: 5, unit: 'kg', period: 'year', month: 1, note: 'wheat' }))).toBe('5 kg wheat, every January');
  });
  it('says which month a regular line stops', () => {
    expect(benefitLabel(benefit({ kind: 'flour', quantity: 2, unit: 'maund', period: 'month', except_month: 7, note: 'wheat' })))
      .toBe('2 maund wheat / month, except July');
    expect(benefitLabel(benefit({ kind: 'milk', quantity: 2, unit: 'L', period: 'day', except_month: 7, note: 'morning' })))
      .toBe('2 L milk / day, except July (morning)');
  });
  it('knows when a yearly line is due, across a new year too', () => {
    const july = benefit({ quantity: 5, unit: 'kg', period: 'year', month: 7, note: 'ghee' });
    expect(dueIn(july, '2027-07-01', '2027-07-31')).toBe(true);
    expect(dueIn(july, '2027-06-01', '2027-06-30')).toBe(false);
    expect(dueIn(july, '2027-06-15', '2027-07-01')).toBe(true);
    const january = { ...july, month: 1 };
    expect(dueIn(january, '2026-12-15', '2027-01-14')).toBe(true);
    expect(dueIn(july, '2026-12-15', '2027-01-14')).toBe(false);
    expect(dueIn(july, '2026-08-01', '2027-07-31')).toBe(true);
    expect(dueIn(benefit({ quantity: 5, unit: 'kg', period: 'month', note: 'ghee' }), '2027-07-01', '2027-07-31')).toBe(false);
  });
  it('shows the detail of a milk line', () => {
    expect(benefitLabel(benefit({ kind: 'milk', quantity: 1, unit: 'L', period: 'day', note: 'morning' }))).toBe('1 L milk / day (morning)');
  });
});

describe('PayPackageForm', () => {
  const open = (inputs: Record<string, unknown> = {}, api = fakeApi()) =>
    mount(PayPackageForm, api, { engagement: engagement(), ...inputs }).then((m) => ({ ...m, api }));

  it('posts a whole package once: cash in paisa, wheat, milk and the one-month arrangement', async () => {
    const f = await open();
    await f.type('[name="effective_from"]', '2026-12-01');
    await f.type('[name="cash_minor"]', '30,000');
    await f.click('add-milk');
    await f.type(line(0, 'quantity'), '1');
    await f.type(line(0, 'details'), 'morning');
    await f.click('add-wheat');
    await f.type(line(1, 'quantity'), '1');
    await f.click('add-other');
    await f.type(line(2, 'details'), 'July: 5 kg ghee instead of pay');
    await f.submit();
    expect(f.api.setTerm).toHaveBeenCalledTimes(1);
    expect(f.api.setTerm.mock.calls[0].slice(0, 2)).toEqual(['eng_1', {
      effective_from: '2026-12-01', cash_minor: 3_000_000, cash_period: 'month', note: null, recorded_by: 'Adnan',
      benefits: [
        { kind: 'milk', quantity: 1, unit: 'L', period: 'day', note: 'morning' },
        { kind: 'flour', quantity: 1, unit: 'maund', period: 'month', note: 'wheat' },
        { kind: 'other', quantity: null, unit: null, period: null, note: 'July: 5 kg ghee instead of pay' },
      ],
    }]);
  });

  it('records a place to live with no amount', async () => {
    const f = await open();
    await f.type('[name="cash_minor"]', '7000');
    await f.click('add-accommodation');
    expect(f.q(line(0, 'quantity'))).toBeNull();
    await f.submit();
    expect(f.api.setTerm.mock.calls[0][1].benefits).toEqual([
      { kind: 'accommodation', quantity: null, unit: null, period: null, note: null }]);
  });

  it('starts on the first of the month, which is the day a payroll run looks up', async () => {
    const f = await open();
    expect(f.q<HTMLInputElement>('[name="effective_from"]')!.value).toBe(farmToday().slice(0, 8) + '01');
  });

  it('moves the start to next month when this month already has a package', async () => {
    const first = farmToday().slice(0, 8) + '01';
    const [y, m] = first.split('-').map(Number);
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const f = await open({ takenDates: [first] });
    expect(f.q<HTMLInputElement>('[name="effective_from"]')!.value).toBe(next);
  });

  it('pays a dihari by the day', async () => {
    const f = await open({ engagement: engagement({ kind: 'daily' }) });
    await f.type('[name="cash_minor"]', '1200');
    await f.submit();
    expect(f.api.setTerm.mock.calls[0][1].cash_period).toBe('day');
  });

  it('does not send a package whose pay is blank, and says what is missing', async () => {
    const f = await open();
    await f.submit();
    expect(f.api.setTerm).not.toHaveBeenCalled();
    expect(f.q('[data-role="package-missing"]')!.textContent).toContain('pay');
  });

  it('accepts zero pay, because a wheat-only agreement is real', async () => {
    const f = await open();
    await f.type('[name="cash_minor"]', '0');
    await f.submit();
    expect(f.api.setTerm.mock.calls[0][1].cash_minor).toBe(0);
  });

  it.each(['', '0', '-1', 'one'])('does not send milk with the amount "%s"', async (quantity) => {
    const f = await open();
    await f.type('[name="cash_minor"]', '30000');
    await f.click('add-milk');
    await f.type(line(0, 'quantity'), quantity);
    await f.submit();
    expect(f.api.setTerm).not.toHaveBeenCalled();
    expect(f.q('[data-role="package-missing"]')!.textContent).toContain('milk');
  });

  it('does not send an "other" line that does not say what it is', async () => {
    const f = await open();
    await f.type('[name="cash_minor"]', '30000');
    await f.click('add-other');
    await f.submit();
    expect(f.api.setTerm).not.toHaveBeenCalled();
  });

  it('offers milk once, wheat or flour twice between them, and other many times', async () => {
    const f = await open();
    await f.click('add-milk');
    await f.click('add-wheat');
    await f.click('add-other');
    expect(f.q('[data-role="add-milk"]')).toBeNull();
    expect(f.q('[data-role="add-wheat"]')).toBeTruthy();
    await f.click('add-flour');
    expect(f.q('[data-role="add-wheat"]')).toBeNull();
    expect(f.q('[data-role="add-flour"]')).toBeNull();
    expect(f.q('[data-role="add-other"]')).toBeTruthy();
  });

  it('asks for a unit and how often on an "other" line only once it has an amount', async () => {
    const f = await open();
    await f.type('[name="cash_minor"]', '30000');
    await f.click('add-other');
    await f.type(line(0, 'details'), 'ghee');
    expect(f.q(line(0, 'unit'))).toBeNull();
    expect(f.q(line(0, 'period'))).toBeNull();
    await f.type(line(0, 'quantity'), '5');
    await f.submit();
    expect(f.api.setTerm).not.toHaveBeenCalled();
    await f.type(line(0, 'unit'), 'kg');
    await f.submit();
    expect(f.api.setTerm.mock.calls[0][1].benefits).toEqual([
      { kind: 'other', quantity: 5, unit: 'kg', period: 'month', note: 'ghee' }]);
  });

  it('takes wheat twice: every month, and once a year at harvest', async () => {
    const f = await open();
    await f.type('[name="cash_minor"]', '30000');
    await f.click('add-wheat');
    await f.type(line(0, 'quantity'), '2');
    await f.click('add-wheat');
    expect(f.q<HTMLSelectElement>(line(1, 'period'))!.value).toBe('year');
    expect(f.q('[data-role="add-wheat"]')).toBeNull();
    expect(f.q('[data-role="add-flour"]')).toBeNull();
    await f.type(line(1, 'quantity'), '5');
    await f.type(line(1, 'month'), '7');
    await f.submit();
    expect(f.api.setTerm.mock.calls[0][1].benefits).toEqual([
      { kind: 'flour', quantity: 2, unit: 'maund', period: 'month', note: 'wheat' },
      { kind: 'flour', quantity: 5, unit: 'maund', period: 'year', month: 7, note: 'wheat' }]);
  });

  it('a second wheat line starts monthly when the first is the yearly one', async () => {
    const f = await open();
    await f.click('add-wheat');
    await f.type(line(0, 'period'), 'year');
    await f.click('add-wheat');
    expect(f.q<HTMLSelectElement>(line(1, 'period'))!.value).toBe('month');
  });

  it('will not save two regular or two yearly lines of grain, and says what to change', async () => {
    const f = await open();
    await f.type('[name="cash_minor"]', '30000');
    await f.click('add-wheat');
    await f.type(line(0, 'quantity'), '2');
    await f.click('add-wheat');
    await f.type(line(1, 'quantity'), '5');
    await f.type(line(1, 'period'), 'month');
    expect(f.q('[data-role="package-missing"]')!.textContent).toContain('Make the other once a year');
    await f.submit();
    expect(f.api.setTerm).not.toHaveBeenCalled();
    await f.type(line(0, 'period'), 'year');
    await f.type(line(0, 'month'), '7');
    await f.type(line(1, 'period'), 'year');
    await f.type(line(1, 'month'), '8');
    expect(f.q('[data-role="package-missing"]')!.textContent).toContain('Make the other every month');
  });

  it('records something given once a year, and will not save it without the month', async () => {
    const f = await open();
    await f.type('[name="cash_minor"]', '30000');
    await f.click('add-other');
    await f.type(line(0, 'details'), 'ghee');
    await f.type(line(0, 'quantity'), '5');
    await f.type(line(0, 'unit'), 'kg');
    expect(f.q(line(0, 'month'))).toBeNull();
    await f.type(line(0, 'period'), 'year');
    expect(f.q('[data-role="package-missing"]')!.textContent).toContain('month');
    await f.submit();
    expect(f.api.setTerm).not.toHaveBeenCalled();
    await f.type(line(0, 'month'), '7');
    await f.submit();
    expect(f.api.setTerm.mock.calls[0][1].benefits).toEqual([
      { kind: 'other', quantity: 5, unit: 'kg', period: 'year', month: 7, note: 'ghee' }]);
  });

  it('sends no month once a line is no longer yearly, or has no amount', async () => {
    const yearly = benefit({ quantity: 5, unit: 'kg', period: 'year', month: 7, note: 'ghee' });
    const f = await open({ correcting: term({ benefits: [yearly, { ...yearly, id: 'b9', note: 'rice' }] }) });
    await f.type(line(0, 'period'), 'month');
    await f.type(line(1, 'quantity'), '');
    await f.submit();
    expect(f.api.correctTerm.mock.calls[0][1].benefits).toEqual([
      { kind: 'other', quantity: 5, unit: 'kg', period: 'month', note: 'ghee' },
      { kind: 'other', quantity: null, unit: null, period: null, note: 'rice' }]);
  });

  it('a correction opens a yearly line on its own month and keeps it', async () => {
    const f = await open({ correcting: term({ benefits: [
      benefit({ quantity: 5, unit: 'kg', period: 'year', month: 7, note: 'ghee' })] }) });
    expect(f.q<HTMLSelectElement>(line(0, 'period'))!.value).toBe('year');
    expect(f.q<HTMLSelectElement>(line(0, 'month'))!.value).toBe('7');
    await f.submit();
    expect(f.api.correctTerm.mock.calls[0][1].benefits).toEqual([
      { kind: 'other', quantity: 5, unit: 'kg', period: 'year', month: 7, note: 'ghee' }]);
  });

  it('does not offer milk once a year, because payroll compares it with litres taken', async () => {
    const f = await open();
    await f.click('add-milk');
    await f.click('add-wheat');
    const choices = (n: number) => [...f.q<HTMLSelectElement>(line(n, 'period'))!.options].map((o) => o.value);
    expect(choices(0)).toEqual(['day', 'month']);
    expect(choices(1)).toEqual(['day', 'month', 'year']);
  });

  it('records pay and monthly wheat for eleven months, and other wheat in the twelfth', async () => {
    const f = await open();
    await f.type('[name="cash_minor"]', '30000');
    await f.type('[name="cash_except_month"]', '7');
    await f.click('add-wheat');
    await f.type(line(0, 'quantity'), '2');
    await f.type(line(0, 'except_month'), '7');
    await f.click('add-wheat');
    await f.type(line(1, 'quantity'), '5');
    await f.type(line(1, 'month'), '7');
    expect(f.q(line(1, 'except_month'))).toBeNull();
    await f.submit();
    const body = f.api.setTerm.mock.calls[0][1];
    expect(body.cash_except_month).toBe(7);
    expect(body.benefits).toEqual([
      { kind: 'flour', quantity: 2, unit: 'maund', period: 'month', except_month: 7, note: 'wheat' },
      { kind: 'flour', quantity: 5, unit: 'maund', period: 'year', month: 7, note: 'wheat' }]);
  });

  it('a correction keeps the exception months, and choosing none removes them', async () => {
    const source = term({ cash_except_month: 7, benefits: [
      benefit({ kind: 'milk', quantity: 1, unit: 'L', period: 'day', except_month: 7 })] });
    const f = await open({ correcting: source });
    expect(f.q<HTMLSelectElement>('[name="cash_except_month"]')!.value).toBe('7');
    expect(f.q<HTMLSelectElement>(line(0, 'except_month'))!.value).toBe('7');
    await f.type('[name="cash_except_month"]', '');
    await f.type(line(0, 'except_month'), '');
    await f.submit();
    const body = f.api.correctTerm.mock.calls[0][1];
    expect(body.cash_except_month ?? null).toBeNull();
    expect(body.benefits).toEqual([{ kind: 'milk', quantity: 1, unit: 'L', period: 'day', note: null }]);
  });

  it('drops an exception month from a line that becomes yearly', async () => {
    const f = await open({ correcting: term({ benefits: [
      benefit({ quantity: 5, unit: 'kg', period: 'month', except_month: 7, note: 'ghee' })] }) });
    await f.type(line(0, 'period'), 'year');
    await f.type(line(0, 'month'), '3');
    await f.submit();
    expect(f.api.correctTerm.mock.calls[0][1].benefits).toEqual([
      { kind: 'other', quantity: 5, unit: 'kg', period: 'year', month: 3, note: 'ghee' }]);
  });

  it('offers no exception month on a day rate', async () => {
    const f = await open({ engagement: engagement({ kind: 'daily' }) });
    expect(f.q('[name="cash_except_month"]')).toBeNull();
  });

  it('removes the chosen line and offers it again', async () => {
    const f = await open();
    await f.click('add-milk');
    await f.click('add-other');
    await f.type(line(1, 'details'), 'medical care');
    f.q('[data-line="0"] [data-role="remove-line"]')!.click();
    await f.fixture.whenStable();
    expect(f.q<HTMLInputElement>(line(0, 'details'))!.value).toBe('medical care');
    expect(f.q('[data-role="add-milk"]')).toBeTruthy();
  });

  it('a raise starts from the package in force, so its milk and wheat are not lost', async () => {
    const f = await open({ startFrom: term(), takenDates: ['2026-01-01'] });
    await f.type('[name="cash_minor"]', '32000');
    await f.submit();
    const body = f.api.setTerm.mock.calls[0][1];
    expect(f.api.correctTerm).not.toHaveBeenCalled();
    expect(body.effective_from).not.toBe('2026-01-01');
    expect(body.cash_minor).toBe(3_200_000);
    expect(body.benefits.map((b: any) => [b.kind, b.note])).toEqual([['milk', 'morning'], ['flour', 'wheat']]);
  });

  it('a correction rewrites the same package, keeping its date, period, note and lines', async () => {
    const f = await open({ correcting: term({ cash_period: 'day', note: 'agreed at Eid' }) });
    await f.type('[name="cash_minor"]', '30500');
    await f.submit();
    expect(f.api.setTerm).not.toHaveBeenCalled();
    expect(f.api.correctTerm.mock.calls[0].slice(0, 2)).toEqual(['trm_1', {
      effective_from: '2026-01-01', cash_minor: 3_050_000, cash_period: 'day', note: 'agreed at Eid', recorded_by: 'Adnan',
      benefits: [
        { kind: 'milk', quantity: 1, unit: 'L', period: 'day', note: 'morning' },
        { kind: 'flour', quantity: 1, unit: 'maund', period: 'month', note: 'wheat' },
      ],
    }]);
  });

  it('keeps what was typed and shows the refusal when the server says no', async () => {
    const api = fakeApi();
    api.setTerm.mockRejectedValue(new ApiError({ error: 'invalid_payload', field: 'effective_from', message: 'already a package on that date' }, true));
    const f = await open({}, api);
    let saved = 0;
    f.fixture.componentInstance.saved.subscribe(() => saved++);
    await f.type('[name="cash_minor"]', '30000');
    await f.submit();
    expect(f.el.textContent).toContain('already a package on that date');
    expect(f.q<HTMLInputElement>('[name="cash_minor"]')!.value).toBe('30000');
    expect(saved).toBe(0);
  });

  it('asks for a recording session before it can save', async () => {
    const api = fakeApi();
    const f = await open({}, api);
    TestBed.inject(Session).clear();
    await f.fixture.whenStable();
    expect(f.q('[data-role="package-form"] app-session-required')).toBeTruthy();
    expect(f.q('button[type="submit"]')).toBeNull();
  });
});

describe('the package on the person page', () => {
  const page = (s: WageStatement, fragment: string | null = null) => {
    const api = fakeApi(s);
    return mount(PersonDetail, api, { id: 'per_1' }, fragment).then((m) => ({ ...m, api }));
  };

  it('offers to add one where there is none, saves it, and shows it', async () => {
    const p = await page(statement([]));
    expect(p.q('[data-role="package-eng_1"]')!.textContent).toContain('No package agreed yet');
    await p.click('add-package');
    expect(p.q('[data-role="engagements"]')).toBeNull();
    await p.type('[name="cash_minor"]', '30000');
    p.api.current = statement([term()]);
    await p.submit();
    expect(p.q('[data-role="package-form"]')).toBeNull();
    expect(p.q('[data-role="package-eng_1"]')!.textContent).toContain('1 maund wheat / month');
  });

  it('opens straight into the form when sent there to add a package', async () => {
    const p = await page(statement([]), 'pay-package');
    expect(p.q('[data-role="package-form"]')).toBeTruthy();
  });

  it('does not open the form when the package is already there', async () => {
    const p = await page(statement([term()]), 'pay-package');
    expect(p.q('[data-role="package-form"]')).toBeNull();
  });

  it('corrects the package in force', async () => {
    const p = await page(statement([term()]));
    await p.click('correct-package');
    expect(p.q<HTMLInputElement>('[name="cash_minor"]')!.value).toBe('30000');
    await p.submit();
    expect(p.api.correctTerm.mock.calls[0][0]).toBe('trm_1');
  });

  it('changes it from a new date without touching the old one', async () => {
    const p = await page(statement([term()]));
    await p.click('change-package');
    await p.submit();
    expect(p.api.setTerm.mock.calls[0][0]).toBe('eng_1');
    expect(p.api.correctTerm).not.toHaveBeenCalled();
  });

  it('shows a package that starts later, so a future raise is not invisible', async () => {
    const later = term({ id: 'trm_2', effective_from: '2099-01-01', cash_minor: 3_200_000 });
    const p = await page(statement([term(), later], term()));
    const row = p.q('[data-term="trm_2"]')!;
    expect(row.textContent).toContain('1 Jan 2099');
    expect(row.textContent).toContain('Rs 32,000.00 / month');
    row.querySelector<HTMLButtonElement>('button')!.click();
    await p.fixture.whenStable();
    expect(p.q<HTMLInputElement>('[name="effective_from"]')!.value).toBe('2099-01-01');
  });

  it('cancel closes an untouched form', async () => {
    const p = await page(statement([]));
    await p.click('add-package');
    await p.click('cancel-package');
    expect(p.q('[data-role="package-form"]')).toBeNull();
    expect(p.q('[data-role="engagements"]')).toBeTruthy();
  });
});

describe('getting to the package form', () => {
  it('opening a stint goes on to that person\'s package', async () => {
    const api = fakeApi();
    api.people.mockResolvedValue([{ person_id: 'per_1', identifier: 'imran', name: 'Imran', engaged: false,
      balance_minor: 0, last_period_on: null, last_payment_on: null }] as any);
    const f = await mount(PeopleList, api);
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await f.click('show-open-stint');
    await f.type('select[name="person_id"]', 'per_1');
    f.q('[data-role="add-engagement"]')!.dispatchEvent(new Event('submit'));
    await f.fixture.whenStable();
    expect(go).toHaveBeenCalledWith(['/labour/people', 'per_1'], { fragment: 'pay-package' });
  });

  it('shows the person just added as chosen in the stint form, not "Choose…"', async () => {
    const api = { ...fakeApi(), addPerson: vi.fn(async () => ({ id: 'per_1', identifier: 'bilal' })) };
    const f = await mount(PeopleList, api);
    await f.type('input[name="identifier"]', 'bilal');
    api.people.mockResolvedValue([{ person_id: 'per_1', identifier: 'bilal', name: null, engaged: false,
      balance_minor: 0, last_period_on: null, last_payment_on: null }] as any);
    f.q('form[data-role="add-person"]')!.dispatchEvent(new Event('submit'));
    await f.fixture.whenStable();
    await new Promise((r) => setTimeout(r));
    await f.fixture.whenStable();
    expect(f.q<HTMLSelectElement>('select[name="person_id"]')!.value).toBe('per_1');
  });

  it('payroll links somebody with no package to the place it is added', async () => {
    const api = fakeApi();
    const row = { engagement: engagement(), person: { id: 'per_1', identifier: 'imran', name: 'Imran' }, term: null,
      benefits: [], suggested_minor: null, existing: null, milk: null };
    api.payrollRun.mockResolvedValue({ permanent: [row], daily: [], daily_candidates: [], total_minor: 0, answered: 0, outstanding: 1 });
    const f = await mount(PayrollRunScreen, api);
    expect(f.q<HTMLAnchorElement>('[data-role="agreement"] a')!.getAttribute('href')).toBe('/labour/people/per_1#pay-package');
  });

  it('payroll repeats a milk detail, such as what he pays for it', async () => {
    const api = fakeApi();
    const benefits = [benefit({ kind: 'milk', quantity: 1, unit: 'L', period: 'day', note: 'evening, pays Rs 500 a month' })];
    const row = { engagement: engagement(), person: { id: 'per_1', identifier: 'bilal', name: 'Bilal' }, term: term(),
      benefits, suggested_minor: 2_200_000, existing: null, milk: null };
    api.payrollRun.mockResolvedValue({ permanent: [row], daily: [], daily_candidates: [], total_minor: 0, answered: 0, outstanding: 1 });
    const f = await mount(PayrollRunScreen, api);
    expect(f.q('[data-role="package"]')!.textContent).toContain('pays Rs 500 a month');
  });

  it('payroll points out a yearly line in the month it is due, and lists it quietly otherwise', async () => {
    const month = Number(farmToday().slice(5, 7));
    const yearly = (m: number, note: string) => benefit({ id: note, quantity: 5, unit: 'kg', period: 'year', month: m, note });
    const api = fakeApi();
    const row = { engagement: engagement(), person: { id: 'per_1', identifier: 'imran', name: 'Imran' }, term: term(),
      benefits: [yearly(month, 'ghee'), yearly((month % 12) + 1, 'rice')], suggested_minor: 2_200_000, existing: null, milk: null };
    api.payrollRun.mockResolvedValue({ permanent: [row], daily: [], daily_candidates: [], total_minor: 0, answered: 0, outstanding: 1 });
    const f = await mount(PayrollRunScreen, api);
    const due = f.q('[data-role="due-now"]')!.textContent!;
    expect(due).toContain('5 kg ghee');
    expect(due).not.toContain('rice');
    const rest = f.q('[data-role="package"]')!.textContent!;
    expect(rest).toContain('5 kg rice, every');
    expect(rest).not.toContain('ghee');
  });

  it('payroll fills in 0 and says what is not given in the month the pay stops', async () => {
    const month = Number(farmToday().slice(5, 7));
    const name = MONTH_NAMES[month - 1];
    const api = fakeApi();
    const benefits = [
      benefit({ id: 'b1', kind: 'flour', quantity: 2, unit: 'maund', period: 'month', except_month: month, note: 'wheat' }),
      benefit({ id: 'b2', kind: 'milk', quantity: 1, unit: 'L', period: 'day', note: 'morning' })];
    const row = { engagement: engagement(), person: { id: 'per_1', identifier: 'imran', name: 'Imran' },
      term: term({ cash_except_month: month }), benefits, suggested_minor: 0, existing: null, milk: null };
    api.payrollRun.mockResolvedValue({ permanent: [row], daily: [], daily_candidates: [], total_minor: 0, answered: 0, outstanding: 1 });
    const f = await mount(PayrollRunScreen, api);
    expect(f.q<HTMLInputElement>('[data-role="amount-imran"]')!.value).toBe('0');
    expect(f.q('[data-role="agreement"]')!.textContent).toContain(`except ${name}`);
    expect(f.q('[data-role="not-now"]')!.textContent!.trim()).toBe(`Not given in ${name}: pay · 2 maund wheat`);
    expect(f.q('[data-role="package"]')!.textContent).not.toContain('wheat');
    expect(f.q('[data-role="package"]')!.textContent).toContain('morning');
  });

  it('the person page says which month the pay stops', async () => {
    const f = await mount(PersonDetail, fakeApi(statement([term({ cash_except_month: 7 })])), { id: 'per_1' });
    expect(f.q('[data-role="package-eng_1"]')!.textContent).toContain('/ month, except July');
  });
});
