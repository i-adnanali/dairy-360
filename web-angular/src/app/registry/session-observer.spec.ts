import { observerOn, observerToSend } from './session-observer';

describe('who did a saved session', () => {
  const rows = (...names: (string | null)[]) => names.map((observed_by) => ({ observed_by }));

  it('is one name when every saved row agrees, and none when they do not', () => {
    expect(observerOn(rows('Bilal', 'Bilal'))).toEqual({ name: 'Bilal', several: false });
    expect(observerOn(rows('Bilal', 'Nadia'))).toEqual({ name: '', several: true });
    expect(observerOn(rows('Bilal', null))).toEqual({ name: '', several: true });
    expect(observerOn(rows(null, null))).toEqual({ name: '', several: false });
    expect(observerOn([])).toEqual({ name: '', several: false });
  });

  it('is sent when there is a name, cleared when one was removed, and otherwise left unsaid', () => {
    expect(observerToSend(' Nadia ', 'Bilal')).toEqual({ observed_by: 'Nadia' });
    expect(observerToSend('', 'Bilal')).toEqual({ observed_by: null });
    expect(observerToSend('', '')).toEqual({});
  });
});
