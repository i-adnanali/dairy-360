import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';

import { SessionBoard, buildSlots, selectedSlotKey, stripSlots } from './session-board';
import { RegistryApi } from '../api';
import type { DayBoard } from '../types';

const BOARD: DayBoard = {
  on: '2026-09-07',
  milking: [
    { session: 'morning', expected: 3, recorded: 3, complete: true },
    { session: 'evening', expected: 3, recorded: 0, complete: false },
  ],
  dispatch: [
    { session: 'morning', expected: 2, recorded: 2, complete: true },
    { session: 'evening', expected: 2, recorded: 0, complete: false },
  ],
  earlier: { from_on: '2026-08-08', dispatch: [], dispatch_total: 0, milking: [], milking_total: 0 },
  feed: { state: 'complete', summary: 'Fed' },
  payroll: { from_on: '2026-09-01', to_on: '2026-09-30', outstanding: 0, permanent: 0 },
  payroll_previous: null,
  breeding: { on: '2026-09-07', tasks: [], overdue: 0, due: 0, cases: [] },
};
const clone = () => structuredClone(BOARD);
const state = (b: DayBoard, half: 'morning' | 'evening') =>
  Object.fromEntries(buildSlots(b, half).map((s) => [s.key, s.state]));

describe('buildSlots', () => {
  it('lists the five sessions in the order the day runs', () => {
    expect(buildSlots(clone(), 'evening').map((s) => s.label)).toEqual([
      'Morning milking', 'Morning dispatch', 'Feeding', 'Evening milking', 'Evening dispatch',
    ]);
  });

  it('flags only the sessions that are actually outstanding, and lights the first of them', () => {
    const s = state(clone(), 'evening');
    expect(s['milk-morning']).toBe('done');
    expect(s['milk-evening']).toBe('lit');
    expect(s['dispatch-evening']).toBe('open');
    expect(buildSlots(clone(), 'evening').find((x) => x.key === 'milk-evening')!.figure).toBe('0/3');
  });

  it('calls a morning session still open in the evening LATE, in words, and does not light it', () => {
    const b = clone();
    b.milking[0] = { session: 'morning', expected: 3, recorded: 1, complete: false };
    const slots = buildSlots(b, 'evening');
    const morning = slots.find((x) => x.key === 'milk-morning')!;
    expect(morning.state).toBe('late');
    expect(morning.caption).toMatch(/^Late · /);
    expect(slots.find((x) => x.state === 'lit')!.key).toBe('milk-evening');
  });

  it('reads an empty farm as nothing expected, never as outstanding', () => {
    const b = clone();
    b.milking = [
      { session: 'morning', expected: 0, recorded: 0, complete: true },
      { session: 'evening', expected: 0, recorded: 0, complete: true },
    ];
    b.dispatch = structuredClone(b.milking);
    const slots = buildSlots(b, 'morning');
    expect(slots.filter((x) => x.key !== 'feed').every((x) => x.state === 'none')).toBe(true);
    expect(slots.find((x) => x.key === 'milk-morning')!.caption).toBe('Nothing expected');
    expect(slots.some((x) => x.state === 'lit')).toBe(false);
  });

  it('never makes feeding late, and may light it in either half', () => {
    const b = clone();
    b.feed = { state: 'unrecorded', summary: '' };
    b.milking.forEach((m) => { m.complete = true; m.recorded = m.expected; });
    b.dispatch.forEach((m) => { m.complete = true; m.recorded = m.expected; });
    expect(state(b, 'evening')['feed']).toBe('lit');
  });

  it('a partly recorded feeding is not called unrecorded', () => {
    const b = clone();
    const caption = (state: string) => {
      b.feed = { state, summary: '' } as never;
      return buildSlots(b, 'evening').find((x) => x.key === 'feed')!.caption;
    };
    expect(caption('partial')).toBe('Partly recorded');
    expect(caption('unrecorded')).toBe('Not recorded');
    expect(caption('complete')).toBe('Recorded');
  });

  it('lights the milk sessions of the half before an unrecorded feeding', () => {
    // Feeding is third in the list, so it used to beat both evening sessions.
    const b = clone();
    b.feed = { state: 'unrecorded', summary: '' };
    expect(state(b, 'evening')).toMatchObject({ 'milk-evening': 'lit', feed: 'open' });
    b.milking[1] = { session: 'evening', expected: 0, recorded: 0, complete: true };
    expect(state(b, 'evening')).toMatchObject({ 'dispatch-evening': 'lit', feed: 'open' });
    b.dispatch[1] = { session: 'evening', expected: 2, recorded: 2, complete: true };
    expect(state(b, 'evening')['feed']).toBe('lit');
  });

  it('lights feeding in the morning before the evening sessions, which are not due', () => {
    const b = clone();
    b.feed = { state: 'unrecorded', summary: '' };
    expect(state(b, 'morning')).toMatchObject({ feed: 'lit', 'milk-evening': 'open' });
  });

  it('links each slot to the exact session that clears it', () => {
    const evening = buildSlots(clone(), 'evening').find((x) => x.key === 'dispatch-evening')!;
    expect(evening.link).toEqual(['/milk/dispatch']);
    expect(evening.query).toEqual({ on: '2026-09-07', session: 'evening' });
  });
});

describe('stripSlots', () => {
  const quietMilking = () => {
    const b = clone();
    b.milking = b.milking.map((m) => ({ ...m, expected: 0, recorded: 0, complete: true }));
    return buildSlots(b, 'evening');
  };
  it('leaves out a session nobody is expected in', () => {
    expect(stripSlots(quietMilking(), null).map((s) => s.key)).toEqual(['dispatch-morning', 'feed', 'dispatch-evening']);
  });
  it('keeps it while its own sheet is open, so the strip can still say so', () => {
    expect(stripSlots(quietMilking(), 'milk-evening').map((s) => s.key)).toContain('milk-evening');
  });
});

describe('SessionBoard', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function strip(b: DayBoard): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: RegistryApi, useValue: { today: () => Promise.resolve(b) } },
      ],
    });
    const f = TestBed.createComponent(SessionBoard);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }
  const words = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

  it('says each state in a word beside the count, and what is counted to a screen reader', async () => {
    const el = await strip(clone());
    expect(words(el.querySelector('[data-slot="milk-morning"]')!)).toBe('Morning milking 3/3 Recorded');
    expect(words(el.querySelector('[data-slot="feed"]')!)).toBe('Feeding Recorded');
    const open = [...el.querySelectorAll('[data-state="open"], [data-state="lit"], [data-state="late"]')];
    expect(open.length).toBeGreaterThan(0);
    for (const s of open) expect(words(s)).toMatch(/ (animals|buyers) recorded$/);
    expect(el.querySelector('[data-role="sessions-all-done"]')).toBeNull();
  });

  it('says in the same row that every session is recorded', async () => {
    const b = clone();
    for (const s of [...b.milking, ...b.dispatch]) { s.recorded = s.expected; s.complete = true; }
    const el = await strip(b);
    const done = el.querySelector('[data-role="sessions-all-done"]')!;
    expect(done.closest('ol')).not.toBeNull();
    expect(words(done)).toBe('Every session today is recorded.');
  });

  it('renders a navigable list with the lit slot marked as the current step', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: RegistryApi, useValue: { today: () => Promise.resolve(clone()) } },
      ],
    });
    const f = TestBed.createComponent(SessionBoard);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const nav = el.querySelector('nav[data-role="session-board"]')!;
    expect(nav.getAttribute('aria-label')).toBe("Today's sessions");
    const links = nav.querySelectorAll('a');
    expect(links.length).toBe(5);
    // "Now" is a word, not a current-page claim; nothing is "current" on Today.
    expect(el.querySelectorAll('[aria-current]').length).toBe(0);
    expect(el.querySelectorAll('.slot-now').length).toBeLessThanOrEqual(1);
    const href = el.querySelector('[data-slot="dispatch-evening"]')!.getAttribute('href')!;
    expect(href).toContain('/milk/dispatch');
    expect(href).toContain('session=evening');
  });
});

describe('selectedSlotKey', () => {
  const today = '2026-09-07';
  it('marks the exact sheet open today, separately from the "Now" session', () => {
    expect(selectedSlotKey('/milk/dispatch?on=2026-09-07&session=evening', 'morning', today)).toBe('dispatch-evening');
    expect(selectedSlotKey('/milk/dispatch/session?on=2026-09-07&session=evening', 'morning', today)).toBe('dispatch-evening');
    expect(selectedSlotKey('/milk/milking?session=morning', 'evening', today)).toBe('milk-morning');
    expect(selectedSlotKey('/feed/daily/2026-09-07', 'morning', today)).toBe('feed');
  });
  it('claims nothing for another day or for the rest of Feed', () => {
    expect(selectedSlotKey('/milk/milking?on=2026-09-01&session=morning', 'morning', today)).toBeNull();
    expect(selectedSlotKey('/feed', 'morning', today)).toBeNull();
    expect(selectedSlotKey('/feed/crops/abc', 'morning', today)).toBeNull();
    expect(selectedSlotKey('/feed/daily/2026-09-01', 'evening', today)).toBeNull();
  });
  it('reads a sheet opened without a session as the likely one', () => {
    expect(selectedSlotKey('/milk/milking', 'evening', today)).toBe('milk-evening');
  });
  it('marks nothing outside the sessions', () => {
    expect(selectedSlotKey('/milk/buyers', 'morning', today)).toBeNull();
    expect(selectedSlotKey('/feedback', 'morning', today)).toBeNull();
    expect(selectedSlotKey('/animals', 'morning', today)).toBeNull();
    expect(selectedSlotKey('/', 'morning', today)).toBeNull();
  });
});
