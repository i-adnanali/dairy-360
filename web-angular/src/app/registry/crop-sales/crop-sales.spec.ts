import { Component, provideZonelessChangeDetection, signal, viewChild } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CropSales, type SaleRecordAction } from './crop-sales';
import { ApiError, RegistryApi } from '../api';
import { Session } from '../session';
import { blankFeed, type FeedRecord, type SalesSummary, type SaleView } from '../feed-model';

const payment = (id: string, sale_id: string, amount_minor: number, on = '2026-12-01', method = 'cash') =>
  ({ ...blankFeed(), id, revision: 1, sale_id, on, amount_minor, method });
const sale = (id: string, buyer: string, over: Partial<SaleView> = {}): SaleView =>
  ({ ...blankFeed(), id, revision: 1, crop_id: 'crop', buyer, kanals: 5, rate_minor: 100000,
    due_minor: 500000, paid_minor: 300000, balance_minor: 200000, payments: [], ...over });
const summary = (over: Partial<SalesSummary> = {}): SalesSummary =>
  ({ sales: 2, unrated: 0, kanals_sold: 8, kanals_total: 24, kanals_kept: 16, kanals_over: 0, due_minor: 800000,
    paid_minor: 600000, owed_minor: 200000, credit_minor: 0, expense_minor: 250000, net_minor: 550000, ...over });
const A = sale('a', 'Buyer A', { payments: [payment('pay-a', 'a', 300000, '2026-12-01', 'bank')] });
const B = sale('b', 'Buyer B', { kanals: 3, due_minor: 300000, balance_minor: 0,
  payments: [payment('pay-b', 'b', 300000)] });
const crop = (sales: SaleView[], over: Partial<SalesSummary> = {}): FeedRecord =>
  ({ ...blankFeed(), id: 'crop', label: 'Berseem', acreage: 3, sales, sales_summary: summary(over),
    expenses: [{ ...blankFeed(), id: 'seed', crop_id: 'crop', on: '2026-11-01', amount_minor: 250000 }] });

@Component({
  imports: [CropSales],
  template: `
    <ng-template #history let-heading>HISTORY PANEL {{ heading }}</ng-template>
    <app-crop-sales [crop]="crop()" [history]="history" [historyFor]="historyFor()" (changed)="changed = changed + 1"
      (showHistory)="shown = $event; historyFor.set($event.record.id)" (closeHistory)="historyFor.set(null)"
      (removeRecord)="removed = $event" />`,
})
class Host {
  readonly crop = signal<FeedRecord>(crop([A, B]));
  readonly historyFor = signal<string | null>(null);
  readonly sales = viewChild.required(CropSales);
  changed = 0;
  shown: SaleRecordAction | null = null;
  removed: SaleRecordAction | null = null;
}
let write: ReturnType<typeof vi.fn>;
async function settle(f: ComponentFixture<unknown>) {
  await new Promise((r) => setTimeout(r, 0));
  await f.whenStable();
  f.detectChanges();
}
async function show(record: FeedRecord): Promise<ComponentFixture<Host>> {
  write = vi.fn().mockResolvedValue({ ...blankFeed(), id: 'saved', revision: 1 });
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([]),
    { provide: RegistryApi, useValue: { feedWrite: write } }] });
  TestBed.inject(Session).set('direct_entry', 'farmer');
  const f = TestBed.createComponent(Host);
  f.componentInstance.crop.set(record);
  await settle(f);
  return f;
}
const text = (f: ComponentFixture<unknown>, role?: string) =>
  ((role ? f.nativeElement.querySelector(`[data-role="${role}"]`) : f.nativeElement)?.textContent ?? '').replace(/\s+/g, ' ').trim();
async function press(f: ComponentFixture<unknown>, role: string) {
  (f.nativeElement.querySelector(`[data-role="${role}"]`) as HTMLButtonElement).click();
  await settle(f);
}
function type(f: ComponentFixture<unknown>, name: string, value: string) {
  const el = f.nativeElement.querySelector(`[name="${name}"]`) as HTMLInputElement;
  el.value = value;
  el.dispatchEvent(new Event('input'));
  f.detectChanges();
}

describe('sales on the crop page', () => {
  it('says what each buyer owes and what the crop earned', async () => {
    const f = await show(crop([A, B]));
    expect(text(f, 'sale-a')).toContain('Owes Rs 2,000.00');
    expect(text(f, 'sale-b')).toContain('Settled');
    expect(text(f, 'sales-land')).toBe('Sold 8 kanals · 16 of 24 kept for the animals');
    expect(text(f, 'sales-money')).toContain('Sales Rs 8,000.00 − crop costs Rs 2,500.00 = Rs 5,500.00');
    expect(text(f, 'sales-money')).toContain('Received so far Rs 6,000.00');
    expect(text(f)).toContain('Crop costs are the expenses below. Wages in payroll are not included.');
  });
  it('with no cost entered, says so instead of taking away Rs 0.00', async () => {
    const f = await show({ ...crop([A, B], { expense_minor: 0, net_minor: 800000 }), expenses: [] });
    expect(text(f, 'sales-money')).toBe('Sales Rs 8,000.00 · Crop costs: none entered · Received so far Rs 6,000.00');
  });
  it('with no payment yet, says so as the table does', async () => {
    const f = await show(crop([sale('a', 'Buyer A', { rate_minor: null, due_minor: null, balance_minor: null, paid_minor: 0 })],
      { sales: 1, unrated: 1, due_minor: 0, paid_minor: 0, owed_minor: 0, net_minor: null }));
    expect(text(f, 'sales-money')).toBe('Received so far: none yet');
    expect(text(f)).not.toContain('Rs 0.00');
  });
  it('a buyer who paid too much is in credit', async () => {
    const f = await show(crop([sale('a', 'Buyer A', { paid_minor: 600000, balance_minor: -100000 })]));
    expect(text(f, 'sale-a')).toContain('In credit Rs 1,000.00');
  });
  it('a sale with no rate is never shown as nothing due', async () => {
    const f = await show(crop(
      [sale('a', 'Buyer A', { rate_minor: null, due_minor: null, balance_minor: null })],
      { sales: 1, unrated: 1, due_minor: 0, paid_minor: 300000, owed_minor: 0, net_minor: null },
    ));
    expect(text(f, 'sale-a')).toContain('Rate not agreed');
    expect(text(f, 'sale-a')).toContain('Rs 3,000.00');
    expect(text(f, 'sales-unrated')).toBe('1 sale has no rate yet, so nothing is counted as due for it. Its payments are in the amount received.');
    expect(text(f, 'sales-money')).toBe('Received so far Rs 3,000.00');
    expect(text(f)).not.toContain('Rs 0.00');
  });
  it('puts the balance beside the buyer, where a phone shows it without scrolling', async () => {
    const f = await show(crop([A, B]));
    const heads = [...f.nativeElement.querySelectorAll('[data-role="crop-sales"] th')].map((h: any) => h.textContent.trim());
    expect(heads.slice(0, 2)).toEqual(['Buyer', 'Balance']);
    const cells = [...f.nativeElement.querySelectorAll('[data-role="sale-a"] td')].map((c: any) => c.textContent.trim());
    expect(cells.slice(0, 2)).toEqual(['Buyer A', 'Owes Rs 2,000.00']);
  });
  it('two unrated sales read as two', async () => {
    const f = await show(crop([A, B], { unrated: 2 }));
    expect(text(f, 'sales-unrated')).toBe('2 sales have no rate yet, so nothing is counted as due for them. Their payments are in the amount received.');
  });
  it('warns when more is sold than the crop has', async () => {
    const f = await show(crop([A], { kanals_sold: 26, kanals_kept: 0, kanals_over: 2 }));
    const land = f.nativeElement.querySelector('[data-role="sales-land"]') as HTMLElement;
    expect(land.getAttribute('role')).toBe('status');
    expect(text(f, 'sales-land')).toBe('Sold 26 kanals, 2 more than the 24 on this crop. Check the acreage or the sales.');
  });
  it('unknown acreage says only what was sold', async () => {
    const f = await show(crop([A], { kanals_sold: 5, kanals_total: null, kanals_kept: null }));
    expect(text(f, 'sales-land')).toBe('Sold 5 kanals');
  });
  it('an unsold crop says so', async () => {
    const f = await show(crop([], { sales: 0, net_minor: null, paid_minor: 0 }));
    expect(text(f)).toContain('No sales recorded for this crop.');
    expect(f.nativeElement.querySelector('[data-role="sales-money"]')).toBeNull();
  });
  it("records a payment against the buyer whose button was pressed", async () => {
    const f = await show(crop([A, B]));
    await press(f, 'add-payment-b');
    expect(text(f, 'sales-form')).toContain('Payment from Buyer B · 3 kanals');
    type(f, 'on', '2026-12-05');
    type(f, 'amount', '100');
    await f.componentInstance.sales().editor()!.save();
    expect(write.mock.calls[0][0]).toBe('sale_payments');
    expect(write.mock.calls[0][1]).toMatchObject({ sale_id: 'b', amount_minor: 10000 });
    await settle(f);
    expect(f.componentInstance.changed).toBe(1);
    expect(f.nativeElement.querySelector('[data-role="sales-form"]')).toBeNull();
  });
  it('switching straight from one buyer to another moves the payment too', async () => {
    const f = await show(crop([A, B]));
    await press(f, 'add-payment-b');
    await press(f, 'add-payment-a');
    expect(f.componentInstance.sales().editor()!.draft.sale_id).toBe('a');
  });
  it('unsaved typing is not thrown away by opening another form', async () => {
    const f = await show(crop([A, B]));
    await press(f, 'add-payment-b');
    type(f, 'amount', '100');
    const ask = vi.spyOn(f.componentInstance.sales().editor()!.writer, 'transition').mockResolvedValue(false);
    await press(f, 'add-sale');
    expect(ask).toHaveBeenCalled();
    expect(text(f, 'sales-form')).toContain('Payment from Buyer B');
  });
  it('opens a buyer to list payments, each with its own actions', async () => {
    const f = await show(crop([A, B]));
    expect(f.nativeElement.querySelector('[data-role="payment-pay-a"]')).toBeNull();
    await press(f, 'open-sale-a');
    expect(text(f, 'payment-pay-a')).toContain('Bank');
    expect(text(f, 'payment-pay-a')).toContain('Rs 3,000.00');
    await press(f, 'remove-payment-pay-a');
    expect(f.componentInstance.removed).toMatchObject({ entity: 'sale_payments', record: { id: 'pay-a' } });
    await press(f, 'remove-sale-a');
    expect(f.componentInstance.removed).toMatchObject({ entity: 'sales', record: { id: 'a' } });
    await press(f, 'history-payment-pay-a');
    expect(f.componentInstance.shown).toMatchObject({ entity: 'sale_payments', record: { id: 'pay-a' } });
    expect(text(f)).toContain('HISTORY PANEL Payment history');
    await press(f, 'history-payment-pay-a');
    expect(text(f)).not.toContain('HISTORY PANEL');
  });
  it('corrects the saved sale, not a new one', async () => {
    const f = await show(crop([A, B]));
    await press(f, 'open-sale-b');
    await press(f, 'correct-sale-b');
    type(f, 'kanals', '4');
    await f.componentInstance.sales().editor()!.save();
    expect(write.mock.calls[0][0]).toBe('sales/b');
    expect(write.mock.calls[0][1]).toMatchObject({ crop_id: 'crop', kanals: 4, rate_minor: 100000 });
  });
  it('closes the form on a payment that has been removed', async () => {
    const f = await show(crop([A, B]));
    await press(f, 'open-sale-a');
    await press(f, 'correct-payment-pay-a');
    expect(text(f, 'sales-form')).toContain('Correct payment');
    f.componentInstance.crop.set(crop([{ ...A, payments: [] }, B]));
    await settle(f);
    expect(f.nativeElement.querySelector('[data-role="sales-form"]')).toBeNull();
  });
  it('does not carry one form\'s refusal onto the next', async () => {
    const f = await show(crop([A, B]));
    write.mockRejectedValueOnce(new ApiError({ error: 'invalid', message: 'buyer is required.', field: 'buyer' }, true));
    await press(f, 'add-sale');
    await f.componentInstance.sales().editor()!.save();
    await settle(f);
    expect(text(f, 'sales-form')).toContain('buyer is required.');
    await press(f, 'add-payment-a');
    expect(text(f, 'sales-form')).toContain('Payment from Buyer A');
    expect(text(f, 'sales-form')).not.toContain('buyer is required.');
  });
  it('closes a payment form when its sale is gone', async () => {
    const f = await show(crop([A, B]));
    await press(f, 'add-payment-b');
    f.componentInstance.crop.set(crop([A]));
    await settle(f);
    expect(f.nativeElement.querySelector('[data-role="sales-form"]')).toBeNull();
  });
});
