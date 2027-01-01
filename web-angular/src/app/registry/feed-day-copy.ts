// Starting an unrecorded day from one that is already recorded.
//
// Most days are fed as the day before was, and typing three lines again is where
// mistakes come from. What was FED is copied. What somebody SAW on that day is
// not: whether there was enough, the day's notes and where the entry came from
// are asked again. The result is a draft; the owner still checks and saves it.

import { type FeedLine, type FeedRecord, type FeedSource } from './feed-model';

export interface CopyTarget {
  on: string;
  /** The crops that can be a source on that day. */
  crops: string[];
  purchases: { id: string; on: string }[];
  /** Who was in each group on that day, by animal id. */
  herd: string[];
  milking: string[];
}
export interface DayCopy {
  draft: Pick<FeedRecord, 'fresh_status' | 'additional_status' | 'assessment' | 'lines'>;
  /** The lines, by position, that lost a source the new day cannot have had. */
  dropped: number[];
  /** The lines whose animals are not the ones of the day copied from. */
  regrouped: { index: number; joined: string[]; left: string[] }[];
}

const OFFERED = 14;

/** Recorded days with feed on them: earlier ones first, the nearest of each first. */
export function copyableDays(days: readonly FeedRecord[], on: string): FeedRecord[] {
  const fed = days.filter((d) => d.lines.length > 0 && d.on !== on);
  const earlier = fed.filter((d) => d.on < on).sort((a, b) => (a.on < b.on ? 1 : -1));
  const later = fed.filter((d) => d.on > on).sort((a, b) => (a.on < b.on ? -1 : 1));
  return [...earlier, ...later].slice(0, OFFERED);
}

export function copyDay(from: FeedRecord, to: CopyTarget): DayCopy {
  const possible = (s: FeedSource) =>
    s.kind === 'crop'
      ? to.crops.includes(s.ref_id ?? '')
      : s.kind !== 'purchase' || to.purchases.some((p) => p.id === s.ref_id && p.on <= to.on);
  const recipients = (l: FeedLine) =>
    l.recipients === 'herd'
      ? [...to.herd]
      : l.recipients === 'milking'
        ? [...to.milking]
        : l.animal_ids.filter((id) => to.herd.includes(id));
  const lines = from.lines.map(
    (l): FeedLine => ({
      item_id: l.item_id,
      quantity: l.quantity,
      unit: l.unit,
      preparation: l.preparation,
      recipients: l.recipients,
      animal_ids: recipients(l),
      recipients_confirmed: false,
      sources: l.sources.filter(possible).map((s) => ({ ...s })),
      purpose: l.purpose,
      notes: l.notes,
    }),
  );
  return {
    draft: {
      fresh_status: from.fresh_status,
      additional_status: from.additional_status,
      assessment:
        from.fresh_status === 'none' ? 'not_applicable' : from.fresh_status === 'unknown' ? 'unknown' : '',
      lines,
    },
    regrouped: from.lines.flatMap((l, index) => {
      const now = lines[index].animal_ids;
      const joined = now.filter((id) => !l.animal_ids.includes(id));
      const left = l.animal_ids.filter((id) => !now.includes(id));
      return joined.length || left.length ? [{ index, joined, left }] : [];
    }),
    dropped: from.lines.flatMap((l, i) => (l.sources.every(possible) ? [] : [i])),
  };
}
