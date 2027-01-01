// A feed purchase before and after it is saved: what it costs, and how the pages write it.
//
// The amounts repeat the server's arithmetic (normalize() in server/src/registry/feed.ts) so the
// form can show a total while it is being filled in. The server's figure is the record; the specs
// on both sides use the same examples.

import { type FeedRecord } from './feed-model';
import { amountMinor, formatMinor } from './money';

const KG: Record<string, number> = { g: 0.001, kg: 1, tonne: 1000 };
const positive = (n: number | null | undefined): n is number => typeof n === 'number' && n > 0;

/** The kilograms in a number of sacks, to the gram. Null until both are known. */
export function sackKilograms(sacks: number | null | undefined, sackKg: number | null | undefined): number | null {
  return positive(sacks) && positive(sackKg) ? Math.round(sacks * sackKg * 1000) / 1000 : null;
}

/** Goods in paisa, before transport and other charges. Null while they are unknown or cannot be worked out. */
export function goodsMinor(p: FeedRecord): number | null {
  if (p.pricing === 'total') return p.goods_minor;
  if (p.pricing !== 'rate' || p.basis_price_minor === null) return null;
  if (p.sacks != null || p.sack_kg != null)
    return positive(p.sacks) && positive(p.sack_kg) ? amountMinor(p.sacks, p.basis_price_minor, 1) : null;
  if (!positive(p.quantity) || !positive(p.basis_quantity) || !p.unit || !p.basis_unit) return null;
  const [from, to] = [KG[p.unit.toLowerCase()], KG[p.basis_unit.toLowerCase()]];
  if (p.unit !== p.basis_unit && !(from && to)) return null;
  return amountMinor(p.quantity * (p.unit === p.basis_unit ? 1 : from / to), p.basis_price_minor, p.basis_quantity);
}

/** "2 sacks (80 kg)", or the quantity as it was recorded. */
export function purchaseQuantity(p: FeedRecord): string {
  if (p.quantity === null) return 'Unmeasured';
  const amount = `${p.quantity} ${p.unit}`;
  return p.sacks ? `${p.sacks} ${p.sacks === 1 ? 'sack' : 'sacks'} (${amount})` : amount;
}

/** What one sack cost, without transport and other charges. Null where it was not bought in sacks or is not known. */
export function sackPrice(p: FeedRecord): number | null {
  if (!p.sacks) return null;
  if (p.pricing === 'rate') return p.basis_price_minor;
  return p.pricing === 'total' && p.goods_minor !== null ? Math.round(p.goods_minor / p.sacks) : null;
}

/** "Rs 4,900.00 / sack", or the price as it was agreed: never turned into another unit. */
export function purchasePrice(p: FeedRecord): string {
  const sack = sackPrice(p);
  if (sack !== null) return `${formatMinor(sack)} / sack`;
  return p.pricing === 'rate' && p.basis_price_minor !== null
    ? `${formatMinor(p.basis_price_minor)} / ${p.basis_quantity} ${p.basis_unit}`
    : '—';
}

/** Who this item was last bought from, by delivery date. `except` is the purchase being corrected. */
export function lastSupplier(purchases: readonly FeedRecord[], itemId: string, except = ''): string | null {
  let last: FeedRecord | null = null;
  for (const p of purchases)
    if (p.item_id === itemId && p.supplier && p.id !== except && (!last || p.on > last.on)) last = p;
  return last?.supplier ?? null;
}
