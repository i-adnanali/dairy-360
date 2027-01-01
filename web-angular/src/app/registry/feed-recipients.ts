// Who a feed was given to, in the words every feed page uses.
//
// "Not known" is an answer like the others: it is counted and said, never left
// out, and never turned into a group.

/** The answers, in the order the form asks them. */
export const RECIPIENTS: readonly (readonly [string, string])[] = [
  ['milking', 'Milking animals'],
  ['herd', 'Whole herd'],
  ['selected', 'Chosen animals'],
  ['unspecified', 'Not known'],
];

export function recipientLabel(v: string): string {
  return RECIPIENTS.find(([value]) => value === v)?.[1] ?? 'Who was fed not answered';
}

const WORDS: readonly (readonly [string, string])[] = [
  ['milking', 'milking animals'],
  ['herd', 'the whole herd'],
  ['selected', 'chosen animals'],
];

/** One sentence for a range. `fed` holds each day the feed was given and the groups named on it. */
export function givenToLine(fed: ReadonlyMap<string, ReadonlySet<string>>): string {
  const total = fed.size;
  if (!total) return '';
  const on = (group: string) => [...fed.values()].filter((groups) => groups.has(group)).length;
  const known = WORDS.map(([group, words]) => ({ words, days: on(group) })).filter((g) => g.days);
  const unknown = on('unspecified');
  if (!known.length) return 'Who was fed is not known';
  if (known.length === 1 && !unknown) return `Given to ${known[0].words}${total > 1 ? ` on all ${total} days` : ''}`;
  const [first, ...rest] = known;
  return [
    `Given to ${first.words} on ${first.days} of ${total} days`,
    ...rest.map((g) => `${g.words} on ${g.days}`),
    unknown ? `not known on ${unknown}` : '',
  ].filter(Boolean).join(', ');
}
