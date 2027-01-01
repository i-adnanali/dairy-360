// What a feeding day still needs before it can be checked and saved.
//
// The server decides what a valid day is. This only finds what is still
// unanswered, so the answer is asked for beside its own field, in the form,
// rather than refused at Save on a page that has no fields left to change.

import { type FeedLine, type FeedRecord } from './feed-model';

export interface DayProblem {
  /** The name of the control that needs an answer. */
  field: string;
  message: string;
}

type Item = Pick<FeedRecord, 'id' | 'label' | 'category'>;

function lineProblem(l: FeedLine, i: number): DayProblem | null {
  const at = (field: string, message: string) => ({ field: field + i, message });
  if (!l.item_id) return at('item', 'Choose the feed item for this line, or remove the line.');
  if (l.recipients === 'selected' && !l.animal_ids.length)
    return at('recipients', 'Choose at least one animal, or choose Not known.');
  if ((l.recipients === 'milking' || l.recipients === 'herd') && !l.animal_ids.length)
    return at('recipients', 'No animal was in this group on this day. Choose another answer.');
  if (!l.sources.length) return at('source', 'Choose where it came from. If you do not know, choose Unknown source.');
  if (l.quantity !== null && !(l.quantity > 0))
    return at('quantity', 'Enter a quantity above zero, or leave it blank if it was not weighed.');
  if (l.quantity !== null && !l.unit?.trim())
    return at('unit', 'Enter the unit for this quantity, or leave the quantity blank.');
  return null;
}

/** The first thing the day still needs, or null when it is ready to check. */
export function dayProblem(draft: FeedRecord, items: readonly Item[]): DayProblem | null {
  if (!draft.fresh_status)
    return { field: 'fresh_status', message: 'Say whether fresh fodder was given. Unknown is a valid answer.' };
  if (!draft.assessment)
    return { field: 'assessment', message: 'Say whether there was enough fresh fodder. Unknown is a valid answer.' };
  if (draft.fresh_status === 'given' && draft.assessment === 'not_applicable')
    return { field: 'assessment', message: 'Fresh fodder was given, so say whether there was enough. Unknown is a valid answer.' };
  if (draft.fresh_status === 'none' && draft.assessment !== 'not_applicable')
    return { field: 'assessment', message: 'No fresh fodder was given, so choose Not applicable here.' };
  if (draft.fresh_status === 'unknown' && draft.assessment !== 'unknown')
    return { field: 'assessment', message: 'You do not know whether fresh fodder was given, so choose Unknown here too.' };
  if (!draft.additional_status)
    return { field: 'additional_status', message: 'Say whether additional feed was given. Unknown is a valid answer.' };

  for (const [i, l] of draft.lines.entries()) {
    const problem = lineProblem(l, i);
    if (problem) return problem;
  }

  const item = (l: FeedLine) => items.find((x) => x.id === l.item_id);
  const fresh = draft.lines.filter((l) => item(l)?.category === 'fresh_fodder');
  const other = draft.lines.filter((l) => item(l)?.category !== 'fresh_fodder');
  for (const [field, status, lines, noun] of [
    ['fresh_status', draft.fresh_status, fresh, 'fresh fodder'],
    ['additional_status', draft.additional_status, other, 'additional feed'],
  ] as const) {
    if (status === 'given' && !lines.length)
      return { field, message: `This says given, but no ${noun} is listed below. Add a feed line for it.` };
    if (status !== 'given' && lines.length)
      return { field, message: `${item(lines[0])?.label ?? 'Feed'} is listed below, so choose Given here, or remove that line.` };
  }
  return null;
}
