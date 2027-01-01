import { givenToLine, recipientLabel } from './feed-recipients';

/** Each day's groups for one feed: one entry per feed line on that day. */
const days = (...fed: string[][]) => new Map(fed.map((groups, i) => [`2026-12-${i + 1}`, new Set(groups)]));

describe('who a feed was given to, over a range', () => {
  it('counts the days of each group, and the days nobody knows', () => {
    expect(givenToLine(days(['milking'], ['milking'], ['selected'], ['unspecified'])))
      .toBe('Given to milking animals on 2 of 4 days, chosen animals on 1, not known on 1');
  });
  it('says it once when every day is the same', () => {
    expect(givenToLine(days(['herd'], ['herd']))).toBe('Given to the whole herd on all 2 days');
    expect(givenToLine(days(['milking']))).toBe('Given to milking animals');
  });
  it('never guesses when no day says', () => {
    expect(givenToLine(days(['unspecified'], ['unspecified']))).toBe('Who was fed is not known');
  });
  it('a day with two answers counts for both', () => {
    expect(givenToLine(days(['milking', 'unspecified'], ['milking']))).toBe('Given to milking animals on 2 of 2 days, not known on 1');
  });
  it('says nothing for a feed that was not given', () => {
    expect(givenToLine(days())).toBe('');
  });
  it('names a group as the form does', () => {
    expect(['milking', 'herd', 'selected', 'unspecified', ''].map(recipientLabel))
      .toEqual(['Milking animals', 'Whole herd', 'Chosen animals', 'Not known', 'Who was fed not answered']);
  });
});
