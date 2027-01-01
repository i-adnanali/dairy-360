import { ChangeDetectorRef, provideZonelessChangeDetection } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RegistryApi } from './api';
import { FeedEditor } from './feed-editor/feed-editor';
import { blankFeed, type FeedRecord } from './feed-model';
import { goodsMinor, lastSupplier, purchasePrice, purchaseQuantity } from './feed-purchase';
import { Session } from './session';

const bought = (over: Partial<FeedRecord>): FeedRecord => ({ ...blankFeed(), ...over });

// The same figures as server/src/registry/feed.test.ts: the server's are the record, these are shown before it has them.
describe('what a purchase costs, before it is saved', () => {
  const rate = { pricing: 'rate', basis_price_minor: 490000 };
  it.each([
    ['sacks', { ...rate, sacks: 2, sack_kg: 40 }, 980000],
    ['sacks of an awkward weight', { ...rate, basis_price_minor: 250000, sacks: 3, sack_kg: 33.3335 }, 750000],
    ['one unit', { ...rate, quantity: 400, unit: 'kg', basis_quantity: 40, basis_unit: 'kg', basis_price_minor: 200000 }, 2000000],
    ['kg at a price per tonne', { ...rate, quantity: 500, unit: 'kg', basis_quantity: 1, basis_unit: 'tonne', basis_price_minor: 1000000 }, 500000],
    ['a known total', { pricing: 'total', goods_minor: 560000 }, 560000],
    ['a free one', { pricing: 'total', goods_minor: 0 }, 0],
  ])('%s', (_, over, goods) => expect(goodsMinor(bought(over))).toBe(goods));
  it.each([
    ['an unknown cost', { pricing: 'unknown', sacks: 2, sack_kg: 40 }],
    ['no price yet', { pricing: 'rate', sacks: 2, sack_kg: 40 }],
    ['no sacks at all', { ...rate, sacks: 0, sack_kg: 40 }],
    ['a quantity below zero', { ...rate, quantity: -2, unit: 'kg', basis_quantity: 40, basis_unit: 'kg' }],
    ['no sacks yet', { ...rate, sack_kg: 40 }],
    ['units that cannot be mixed', { ...rate, quantity: 2, unit: 'bag', basis_quantity: 40, basis_unit: 'kg' }],
  ])('%s is not a figure, and never zero', (_, over) => expect(goodsMinor(bought(over))).toBeNull());
});

describe('how a purchase is written', () => {
  it('gives the sacks with their kilograms', () => {
    expect(purchaseQuantity(bought({ sacks: 2, sack_kg: 40, quantity: 80, unit: 'kg' }))).toBe('2 sacks (80 kg)');
    expect(purchaseQuantity(bought({ sacks: 1, sack_kg: 30, quantity: 30, unit: 'kg' }))).toBe('1 sack (30 kg)');
    expect(purchaseQuantity(bought({ quantity: 80, unit: 'kg' }))).toBe('80 kg');
    expect(purchaseQuantity(bought({ unit: 'trolley' }))).toBe('Unmeasured');
  });
  it('gives the price of a sack, and any other price as it was agreed', () => {
    const sacks = { sacks: 2, sack_kg: 30, quantity: 60, unit: 'kg' };
    expect(purchasePrice(bought({ ...sacks, pricing: 'rate', basis_price_minor: 280000 }))).toBe('Rs 2,800.00 / sack');
    expect(purchasePrice(bought({ ...sacks, pricing: 'total', goods_minor: 560000, total_minor: 600000 }))).toBe('Rs 2,800.00 / sack');
    expect(purchasePrice(bought({ quantity: 80, unit: 'kg', pricing: 'rate', basis_price_minor: 490000, basis_quantity: 40, basis_unit: 'kg' }))).toBe('Rs 4,900.00 / 40 kg');
    expect(purchasePrice(bought({ pricing: 'total', goods_minor: 560000 }))).toBe('—');
    expect(purchasePrice(bought({ ...sacks, pricing: 'unknown' }))).toBe('—');
  });
});

describe('the last supplier of an item', () => {
  const rows = [
    bought({ id: 'a', item_id: 'khal', on: '2026-12-08', supplier: 'Dealer A' }),
    bought({ id: 'b', item_id: 'khal', on: '2026-12-24', supplier: 'Dealer B' }),
    bought({ id: 'c', item_id: 'khal', on: '2026-12-28', supplier: null }),
    bought({ id: 'd', item_id: 'chokar', on: '2026-12-30', supplier: 'Dealer C' }),
  ];
  it('is from its newest purchase that names one, never another item\'s', () => {
    expect(lastSupplier(rows, 'khal')).toBe('Dealer B');
    expect(lastSupplier(rows, 'berseem')).toBeNull();
  });
  it('is not the one on the purchase being corrected', () => {
    expect(lastSupplier(rows, 'khal', 'b')).toBe('Dealer A');
  });
});

describe('recording a purchase', () => {
  afterEach(() => document.body.replaceChildren());
  const items = [bought({ id: 'khal', label: 'Khal', sack_kg: 40 }), bought({ id: 'chokar', label: 'Chokar', sack_kg: 30 }), bought({ id: 'hay', label: 'Hay' })];
  const settle = async (f: ComponentFixture<unknown>) => { await new Promise((r) => setTimeout(r, 0)); await f.whenStable(); f.detectChanges(); };
  const form = async (over: { record?: FeedRecord; purchases?: FeedRecord[]; entity?: string } = {}) => {
    const write = vi.fn().mockResolvedValue({ ...blankFeed(), id: 'saved', revision: 1 });
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([]),
      { provide: RegistryApi, useValue: { feedWrite: write } }] });
    TestBed.inject(Session).set('direct_entry', 'farmer');
    const f = TestBed.createComponent(FeedEditor);
    document.body.append(f.nativeElement);
    f.componentRef.setInput('entity', over.entity ?? 'purchases');
    f.componentRef.setInput('items', items);
    f.componentRef.setInput('purchases', over.purchases ?? []);
    if (over.record) f.componentRef.setInput('record', over.record);
    await settle(f); await settle(f);
    const el = f.nativeElement as HTMLElement;
    const box = (name: string) => el.querySelector<HTMLInputElement>(`[name="${name}"]`);
    const put = async (name: string, value: string) => {
      const at = box(name)!;
      at.value = value;
      at.dispatchEvent(new Event(at.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
      await settle(f); await settle(f);
    };
    const total = () => el.querySelector('[data-role="purchase-total"]')!.textContent!.replace(/\s+/g, ' ').trim();
    const save = async () => { await f.componentInstance.save(); await settle(f); await settle(f); };
    return { f, c: f.componentInstance, el, write, box, put, total, save };
  };
  const khal80 = bought({ id: 'p', revision: 1, item_id: 'khal', on: '2026-12-28', quantity: 80, unit: 'kg', pricing: 'rate', basis_price_minor: 490000, basis_quantity: 40, basis_unit: 'kg', goods_minor: 980000, total_minor: 980000 });

  it('an item sold in sacks asks for sacks and the price of one', async () => {
    const s = await form();
    await s.put('item_id', 'khal');
    expect(s.box('sack_kg')!.value).toBe('40');
    expect(s.box('quantity')).toBeNull();
    await s.put('sacks', '2'); await s.put('rate', '4900'); await s.put('transport', '200');
    expect(s.total()).toContain('Rs 10,000.00');
    await s.save();
    expect(s.write.mock.calls[0][1]).toMatchObject({ sacks: 2, sack_kg: 40, pricing: 'rate', basis_price_minor: 490000, transport_minor: 20000, quantity: null, unit: null, basis_quantity: null, basis_unit: null });
  });
  it('any other item is measured as before, and sends no sacks', async () => {
    const s = await form();
    await s.put('item_id', 'hay');
    expect(s.box('sacks')).toBeNull();
    expect(s.box('pricing')!.value).toBe('unknown');
    await s.put('quantity', '3'); await s.put('unit', 'bundle');
    await s.save();
    expect(s.write.mock.calls[0][1]).toMatchObject({ quantity: 3, unit: 'bundle', sacks: null, sack_kg: null });
  });
  it('the weight follows the item until it is typed by hand', async () => {
    const s = await form();
    await s.put('item_id', 'khal'); await s.put('item_id', 'chokar');
    expect(s.box('sack_kg')!.value).toBe('30');
    await s.put('sack_kg', '35'); await s.put('item_id', 'khal');
    expect(s.box('sack_kg')!.value).toBe('35');
  });
  it('going back to an item without sacks takes the sack questions away', async () => {
    const s = await form();
    await s.put('item_id', 'khal'); await s.put('item_id', 'hay');
    expect(s.box('sacks')).toBeNull();
    expect(s.box('pricing')!.value).toBe('unknown');
  });
  it('choosing the item never changes an amount already entered', async () => {
    const s = await form();
    await s.put('quantity', '1'); await s.put('unit', 'trolley'); await s.put('pricing', 'total'); await s.put('goods', '9000');
    await s.put('item_id', 'khal');
    expect(s.box('sacks')).toBeNull();
    expect([s.box('quantity')!.value, s.box('unit')!.value, s.box('goods')!.value]).toEqual(['1', 'trolley', '9000']);
  });
  it('moving between kilograms and sacks keeps the same amount and price', async () => {
    const s = await form({ record: khal80 });
    expect(s.box('measure')!.value).toBe('other');
    await s.put('measure', 'sacks');
    expect([s.box('sacks')!.value, s.box('sack_kg')!.value, s.box('rate')!.value]).toEqual(['2', '40', '4900']);
    expect(s.total()).toContain('Rs 9,800.00');
    await s.put('measure', 'other');
    expect([s.box('quantity')!.value, s.box('unit')!.value, s.box('basis_quantity')!.value, s.box('basis_unit')!.value]).toEqual(['80', 'kg', '40', 'kg']);
    expect(s.c.writer.meaningful()).toBe(false);
  });
  it('a price for another weight is not read as the price of a sack', async () => {
    const s = await form({ record: bought({ ...khal80, basis_quantity: 1, basis_price_minor: 12250 }) });
    await s.put('measure', 'sacks');
    expect(s.box('sacks')!.value).toBe('2');
    expect(s.box('rate')!.value).toBe('');
  });
  it('a saved purchase of sacks opens as sacks with nothing changed', async () => {
    const s = await form({ record: bought({ ...khal80, sacks: 2, sack_kg: 40 }) });
    expect(s.box('sacks')!.value).toBe('2');
    expect(s.c.writer.meaningful()).toBe(false);
  });
  it('sacks left empty are asked for at their own box', async () => {
    const s = await form();
    await s.put('measure', 'sacks');
    await s.save();
    expect(s.write).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(s.box('sacks'));
    expect(s.el.textContent).toContain('Enter the number of sacks');
  });
  it('the total is never Rs 0.00 while it is not known', async () => {
    const s = await form();
    expect(s.total()).toContain('not known');
    await s.put('item_id', 'khal'); await s.put('sacks', '2');
    expect(s.total()).not.toContain('Rs');
  });
  it('says when the quantity and the price cannot be put together', async () => {
    const s = await form();
    await s.put('item_id', 'hay'); await s.put('quantity', '2'); await s.put('unit', 'bag'); await s.put('pricing', 'rate');
    await s.put('rate', '900'); await s.put('basis_quantity', '40'); await s.put('basis_unit', 'kg');
    expect(s.total()).toContain('different units');
  });
  it('gives no total beside a charge that will be refused', async () => {
    const s = await form();
    await s.put('item_id', 'khal'); await s.put('sacks', '2'); await s.put('rate', '4900'); await s.put('transport', '-5');
    expect(s.total()).not.toContain('Rs');
  });
  it('offers the last supplier, and fills it only when asked', async () => {
    const s = await form({ purchases: [bought({ id: 'a', item_id: 'khal', on: '2026-12-08', supplier: 'Dealer A' })] });
    const offer = () => s.el.querySelector<HTMLButtonElement>('[data-role="last-supplier"]');
    expect(offer()).toBeNull();
    await s.put('item_id', 'khal');
    expect(offer()!.textContent).toContain('Dealer A');
    expect(s.c.draft.supplier).toBeNull();
    offer()!.click(); await settle(s.f); await settle(s.f);
    expect(s.box('supplier')!.value).toBe('Dealer A');
    expect(offer()).toBeNull();
    expect(document.activeElement).toBe(s.box('supplier'));
  });
  it('a feed item can say what its sack weighs', async () => {
    const s = await form({ entity: 'items' });
    await s.put('label', 'Khal'); await s.put('sack_kg', '40');
    await s.save();
    expect(s.write.mock.calls[0][1]).toMatchObject({ label: 'Khal', sack_kg: 40 });
  });
});
