// Which crops and deliveries a feed line offers as its source.
//
// The likely ones are listed; the rest are set aside, not refused. Nothing in the
// records ties a crop to a feed, so its name is the only evidence, and a name that
// says nothing keeps the crop on every fresh-fodder line.

import { type FeedLine, type FeedRecord } from './feed-model';

export interface SourceOptions {
  /** The day being recorded. */
  on: string;
  items: readonly FeedRecord[];
  crops: readonly FeedRecord[];
  purchases: readonly FeedRecord[];
  /** A purchase just recorded from the same page. */
  savedPurchase: string;
}
export interface SourceChoices {
  crops: FeedRecord[];
  purchases: FeedRecord[];
  /** Set aside: possible, but not listed until asked for. */
  moreCrops: FeedRecord[];
  morePurchases: FeedRecord[];
}

/** The sack in use and the one before it. */
const RECENT = 2;

const words = (s: string) => ` ${(s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(' ')} `;

/** `all` lists what is set aside too, in its place among the others. */
export function sourceChoices(line: Pick<FeedLine, 'item_id' | 'sources'>, from: SourceOptions, all = false): SourceChoices {
  const chosen = (kind: string, id: string) => line.sources.some((s) => s.kind === kind && s.ref_id === id);

  const fodders = from.items.filter((i) => i.category === 'fresh_fodder');
  const crops = fodders.some((i) => i.id === line.item_id) ? [...from.crops] : [];
  const moreCrops = crops.filter((c) => {
    const named = fodders.filter((i) => i.label.trim() && words(c.label).includes(words(i.label)));
    return named.length > 0 && !named.some((i) => i.id === line.item_id) && !chosen('crop', c.id);
  });

  // A delivery that had not arrived by this day cannot have been fed on it.
  const purchases = from.purchases
    .filter((p) => p.item_id === line.item_id && (p.on <= from.on || chosen('purchase', p.id)))
    .sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0));
  const recent = purchases.filter((p) => p.on <= from.on).slice(0, RECENT);
  const morePurchases = purchases.filter(
    (p) => !recent.includes(p) && !chosen('purchase', p.id) && p.id !== from.savedPurchase,
  );

  return {
    crops: all ? crops : crops.filter((c) => !moreCrops.includes(c)),
    purchases: all ? purchases : purchases.filter((p) => !morePurchases.includes(p)),
    moreCrops,
    morePurchases,
  };
}

/** What the button that lists the rest says; empty when nothing is set aside. */
export function setAsideLabel(c: SourceChoices): string {
  const crops = c.moreCrops.length;
  const early = c.morePurchases.length;
  const parts = [
    crops ? `${crops} other ${crops === 1 ? 'crop' : 'crops'}` : '',
    early ? `${early} earlier ${early === 1 ? 'delivery' : 'deliveries'}` : '',
  ].filter(Boolean);
  return parts.length ? `Show ${parts.join(' and ')}` : '';
}
