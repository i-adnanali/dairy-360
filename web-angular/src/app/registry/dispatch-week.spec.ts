import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { ApiError, RegistryApi } from './api';
import { DispatchWeekScreen } from './dispatch-week/dispatch-week';
import { need, weekEnd } from './dispatch-week/week-figures';
import { draftActivate, draftDeactivate } from './draft-registry';
import { Session } from './session';
import type { DispatchWeek, WeekCell, WeekRow } from './types';

const DAYS = ['18', '19', '20', '21', '22', '23', '24'].map((d) => '2026-12-' + d);
const SESSIONS = DAYS.flatMap((occurred_on) =>
  (['morning', 'evening'] as const).map((session) => ({ occurred_on, session })),
);

function row(id: string, name: string, saved: Record<string, number | 'none'>, over: Partial<WeekRow> = {}, cell: (c: WeekCell) => Partial<WeekCell> = () => ({})): WeekRow {
  return {
    destination_id: id, name, kind: 'household', billable: true, standing: true,
    usual: { morning: 8, evening: 8 }, balance_minor: 100_000,
    cells: SESSIONS.map((s) => {
      const v = saved[s.occurred_on.slice(-2) + (s.session === 'morning' ? 'am' : 'pm')];
      const c: WeekCell = {
        ...s, active: true, expected: true,
        status: v === undefined ? null : v === 'none' ? 'none' : 'taken',
        litres: typeof v === 'number' ? v : null, reason: v === 'none' ? 'away' : null,
        price_minor: 700_000, price_unit_litres: 40,
      };
      return { ...c, ...cell(c) };
    }),
    ...over,
  };
}
const full = (n: number) => Object.fromEntries(DAYS.flatMap((d) => [[d.slice(-2) + 'am', n], [d.slice(-2) + 'pm', n]]));

function week(): DispatchWeek {
  const karim: Record<string, number | 'none'> = { ...full(8), '18am': 'none' };
  delete karim['22pm'];
  delete karim['24pm'];
  return {
    from_on: DAYS[0], to_on: DAYS[6], sessions: SESSIONS,
    rows: [
      row('karim', 'Karim (dodhi)', karim),
      row('home', 'Home', full(3), { billable: false, balance_minor: null, usual: { morning: 3, evening: 3 } }, () => ({ price_minor: null, price_unit_litres: null })),
      row('ali', 'Ali', {}, { standing: false, usual: { morning: null, evening: null }, balance_minor: 0 }, (c) => ({ expected: false, active: c.occurred_on > '2026-12-20' })),
    ],
  };
}

class FakeApi {
  week = week();
  asked: string[] = [];
  sent: { body: any; key: string }[] = [];
  refuse: ApiError | null = null;
  holds: unknown[] = [];
  dispatchWeek(to: string): Promise<DispatchWeek> {
    this.asked.push(to);
    return Promise.resolve(structuredClone(this.week));
  }
  milkingRoster(): Promise<unknown> {
    return Promise.resolve({ rows: this.holds });
  }
  saveDispatchWeek(body: any, key: string): Promise<unknown> {
    this.sent.push({ body, key });
    if (this.refuse) return Promise.reject(this.refuse);
    let added = 0, updated = 0, removed = 0;
    for (const s of body.sessions) {
      const cell = (id: string) => this.week.rows.find((r) => r.destination_id === id)!.cells.find((c) => c.occurred_on === s.occurred_on && c.session === s.session)!;
      for (const e of s.entries) {
        const c = cell(e.destination_id);
        if (c.status === null) added++; else updated++;
        Object.assign(c, { status: e.status, litres: e.litres ?? null });
      }
      for (const id of s.removed ?? []) { removed++; Object.assign(cell(id), { status: null, litres: null }); }
    }
    return Promise.resolve({ sessions: body.sessions.length, added, updated, removed });
  }
}

async function open(api = new FakeApi(), recording = true, url = '/milk/dispatch') {
  // 24 December 2026, 19:00 on the farm: the evening session is the one due.
  vi.useFakeTimers({ now: new Date('2026-12-24T14:00:00Z'), toFake: ['Date'] });
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      { provide: RegistryApi, useValue: api },
      provideRouter([{
        path: '', canActivateChild: [draftActivate],
        children: [
          { path: 'milk/dispatch', component: DispatchWeekScreen, canDeactivate: [draftDeactivate], runGuardsAndResolvers: 'always' },
        ],
      }]),
    ],
  });
  if (recording) TestBed.inject(Session).set('direct_entry', 'adnan');
  const h = await RouterTestingHarness.create(url);
  await h.fixture.whenStable();
  const el = h.fixture.nativeElement as HTMLElement;
  const cell = (id: string, at: string) => el.querySelector<HTMLInputElement>(`[data-cell="${id} 2026-12-${at.slice(0, 2)} ${at.endsWith('am') ? 'morning' : 'evening'}"]`)!;
  const settle = async () => { await h.fixture.whenStable(); h.detectChanges(); await new Promise((r) => setTimeout(r)); };
  const type = async (id: string, at: string, v: string) => {
    const i = cell(id, at);
    i.value = v;
    i.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  };
  const press = async (i: HTMLElement, key: string, init: KeyboardEventInit = {}) => {
    i.focus();
    i.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
    await settle();
  };
  const text = (role: string) => el.querySelector(`[data-role="${role}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
  const submit = async () => { el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true })); await settle(); await settle(); };
  await settle();
  return { api, h, el, cell, type, press, text, submit, settle };
}

describe('Dispatch week', () => {
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });

  it('shows the last seven days, with what is saved, missing and not theirs', async () => {
    const { api, el, cell, text } = await open();
    expect(api.asked).toEqual(['2026-12-24']);
    expect(text('week-name')).toBe('18 to 24 Dec');
    expect(cell('karim', '18pm').value).toBe('8');
    expect(cell('karim', '18am').value).toBe('–');
    expect(cell('karim', '22pm').dataset['state']).toBe('need');
    expect(cell('karim', '22pm').getAttribute('aria-label')).toBe('Karim (dodhi), Tue 22 Dec evening, litres, not answered');
    // Someone who only comes sometimes is never a gap, and is closed before they started.
    expect(cell('ali', '22pm').dataset['state']).toBe('open');
    expect(cell('ali', '19am')).toBeNull();
    expect(el.querySelectorAll('[data-role="rate"]')[1].textContent).toContain('not billed');
  });

  it('counts the gaps and names the oldest', async () => {
    const { text } = await open();
    expect(text('status')).toBe('2 figures still to come, the first for Tue 22 evening.');
  });

  it('does not call this evening late in the morning', () => {
    const c = week().rows[0].cells;
    expect(need(c[13], { on: '2026-12-24', session: 'morning' })).toBe(false);
    expect(need(c[13], { on: '2026-12-24', session: 'evening' })).toBe(true);
    expect(need(c[9], { on: '2026-12-24', session: 'morning' })).toBe(true);
  });

  it('marks a changed figure, says what it was, and moves the totals at once', async () => {
    const { cell, type, text, el } = await open();
    expect(text('week-karim')).toBe('88');
    await type('karim', '23am', '9,5');
    expect(cell('karim', '23am').value).toBe('9.5');
    expect(cell('karim', '23am').dataset['state']).toBe('changed');
    expect(cell('karim', '23am').title).toBe('was 8 L');
    expect(cell('karim', '22pm').title).toBe('usually 8 L');
    expect(text('week-karim')).toBe('89.5');
    expect(text('owes-karim')).toBe('Rs 1,262.50');
    expect(text('status')).toBe('Not saved yet. Wed 23 morning: 1 corrected.');
    await type('karim', '23am', '8');
    expect(cell('karim', '23am').dataset['state']).toBe('saved');
    expect(el.querySelector('[data-role="put-back"]')).toBeNull();
  });

  it('saves only what changed, over several sessions, with buyers still open', async () => {
    const { api, type, submit, text, cell } = await open();
    await type('karim', '22pm', '7.5');
    await type('home', '24pm', 'n');
    await type('karim', '23am', '');
    expect(cell('home', '24pm').value).toBe('–');
    await submit();
    expect(api.sent).toHaveLength(1);
    expect(api.sent[0].body).toEqual({
      sessions: [
        { occurred_on: '2026-12-22', session: 'evening', entries: [{ destination_id: 'karim', status: 'taken', litres: 7.5 }] },
        { occurred_on: '2026-12-23', session: 'morning', entries: [], removed: ['karim'] },
        { occurred_on: '2026-12-24', session: 'evening', entries: [{ destination_id: 'home', status: 'none', reason: null }] },
      ],
      source_form: 'direct_entry', recorded_by: 'adnan',
    });
    expect(text('status')).toContain('Saved 3 figures: 1 new, 1 corrected, 1 cleared.');
    expect(cell('karim', '22pm').dataset['state']).toBe('saved');
    expect(cell('karim', '23am').dataset['state']).toBe('need');
  });

  it('does not save something that is not a figure', async () => {
    const { api, type, submit, text, cell } = await open();
    for (const bad of ['8x', '-3', '1.234', '0']) {
      await type('karim', '22pm', bad);
      expect(text('status')).toBe('Karim (dodhi), Tue 22 evening: type litres, or n for nothing taken.');
      expect(cell('karim', '22pm').getAttribute('aria-invalid')).toBe('true');
      await submit();
    }
    expect(api.sent).toHaveLength(0);
  });

  it('questions a figure far from the usual, both ways, and still lets it be saved', async () => {
    const { api, type, submit, text } = await open();
    await type('karim', '22pm', '80');
    expect(text('unusual')).toBe('Check Karim (dodhi), Tue 22 evening: 80 L, usually 8 L.');
    await type('karim', '22pm', '0.8');
    expect(text('unusual')).toBe('Check Karim (dodhi), Tue 22 evening: 0.8 L, usually 8 L.');
    await type('karim', '22pm', '9');
    expect(text('unusual')).toBeNull();
    await type('karim', '22pm', '80');
    await submit();
    expect(api.sent).toHaveLength(1);
  });

  it('Enter goes down the session and ends at Save; Cmd+Enter saves', async () => {
    const { api, cell, press, type, el } = await open();
    await press(cell('karim', '22pm'), 'Enter');
    expect(document.activeElement).toBe(cell('home', '22pm'));
    // Occasional buyers are reached with the arrows, not pushed in the way of Enter.
    await press(cell('home', '22pm'), 'ArrowDown');
    expect(document.activeElement).toBe(cell('ali', '22pm'));
    await press(cell('ali', '22pm'), 'ArrowUp');
    await press(cell('home', '22pm'), 'Enter');
    expect(document.activeElement).toBe(el.querySelector('[data-role="submit"]'));
    await type('karim', '22pm', '8');
    await press(cell('karim', '22pm'), 'Enter', { metaKey: true });
    expect(api.sent).toHaveLength(1);
  });

  it('puts everything back without saving', async () => {
    const { api, el, cell, type, settle, text } = await open();
    await type('karim', '23am', '80');
    el.querySelector<HTMLButtonElement>('[data-role="put-back"]')!.click();
    await settle();
    expect(cell('karim', '23am').value).toBe('8');
    expect(text('status')).toContain('Put back. Nothing was saved.');
    expect(api.sent).toHaveLength(0);
  });

  it('keeps what was typed when the save is refused, and says why', async () => {
    const { api, cell, type, submit, el } = await open();
    api.refuse = new ApiError({ error: 'no_price_in_force', message: 'Karim has no agreed price' }, true);
    await type('karim', '22pm', '8');
    await submit();
    expect(el.textContent).toContain('Karim has no agreed price');
    expect(cell('karim', '22pm').value).toBe('8');
    expect(cell('karim', '22pm').dataset['state']).toBe('changed');
  });

  it('shows no figures at all, rather than old ones, when it cannot read back a save', async () => {
    const { api, el, type, submit, text } = await open();
    await type('karim', '23am', '9');
    api.dispatchWeek = () => Promise.reject(new Error('the server did not answer'));
    await submit();
    expect(api.sent).toHaveLength(1);
    expect(el.querySelector('table')).toBeNull();
    expect(text('load-error')).toBe('Saved 1 figure: 1 corrected. The week could not be read again: the server did not answer');
  });

  it('asks for a recording instead of offering Save', async () => {
    const { el, type, submit, api } = await open(new FakeApi(), false);
    expect(el.querySelector('[data-role="submit"]')).toBeNull();
    await type('karim', '22pm', '8');
    await submit();
    expect(api.sent).toHaveLength(0);
    expect(TestBed.inject(Session).setupOpen()).toBe(true);
  });

  it('steps by week, never past today, and asks before dropping what was typed', async () => {
    const { api, el, h, type, settle } = await open();
    expect(el.querySelector<HTMLButtonElement>('[data-role="week-next"]')!.disabled).toBe(true);
    await type('karim', '22pm', '8');
    el.querySelector<HTMLButtonElement>('[data-role="week-prev"]')!.click();
    // Not settle(): the navigation is waiting on the question.
    await new Promise((r) => setTimeout(r));
    h.detectChanges();
    document.querySelector<HTMLButtonElement>('[data-role=keep-editing]')!.click();
    await settle();
    expect(api.asked).toEqual(['2026-12-24']);
    await type('karim', '22pm', '');
    el.querySelector<HTMLButtonElement>('[data-role="week-prev"]')!.click();
    await new Promise((r) => setTimeout(r));
    await settle();
    expect(api.asked).toEqual(['2026-12-24', '2026-12-17']);
  });

  it('opens today for a day that has not come or is not a day', async () => {
    const { api } = await open(new FakeApi(), true, '/milk/dispatch?on=2027-01-05');
    expect(api.asked).toEqual(['2026-12-24']);
  });

  it('shows the week a day belongs to: the current one, or the seven days up to it', () => {
    const end = (on: string) => weekEnd(on, '2026-12-24');
    expect(end('2026-12-18')).toBe('2026-12-24');
    expect(end('2026-12-17')).toBe('2026-12-17');
    for (const odd of ['', 'x', '2026-02-30', '2027-01-05']) expect(end(odd)).toBe('2026-12-24');
  });

  it('lands on the first open cell of the session a link asked for', async () => {
    const { cell, settle } = await open(new FakeApi(), true, '/milk/dispatch?on=2026-12-24&session=evening');
    await settle();
    expect(document.activeElement).toBe(cell('karim', '24pm'));
  });

  it('lands on the top of a session that is already answered', async () => {
    const { cell, settle } = await open(new FakeApi(), true, '/milk/dispatch?on=2026-12-20&session=morning');
    await settle();
    expect(document.activeElement).toBe(cell('karim', '20am'));
  });

  it('moves to another session of the same week without asking or losing what was typed', async () => {
    const { api, cell, type, settle } = await open();
    await type('karim', '22pm', '8');
    await TestBed.inject(Router).navigateByUrl('/milk/dispatch?on=2026-12-24&session=evening');
    await settle();
    expect(document.querySelector('[data-role=keep-editing]')).toBeNull();
    expect(cell('karim', '22pm').value).toBe('8');
    expect(api.asked).toHaveLength(1);
    expect(document.activeElement).toBe(cell('karim', '24pm'));
  });

  it('does not pull the caret back to the asked session after a save', async () => {
    const { cell, press, type, settle } = await open(new FakeApi(), true, '/milk/dispatch?on=2026-12-24&session=evening');
    await type('karim', '22pm', '8');
    await press(cell('karim', '22pm'), 'Enter', { ctrlKey: true });
    await settle();
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.activeElement).toBe(cell('karim', '22pm'));
  });

  it('opens the one-session sheet on the session you were in', async () => {
    const { el, cell, settle } = await open();
    const href = () => el.querySelector('[data-role="one-session"]')!.getAttribute('href');
    expect(href()).toBe('/milk/dispatch/session');
    cell('home', '20am').focus();
    await settle();
    expect(href()).toBe('/milk/dispatch/session?on=2026-12-20&session=morning');
  });

  it('still says whose milk may not be sold today', async () => {
    const api = new FakeApi();
    api.holds = [{ animal_id: 'BD-0001', name: 'Noori', health_withdrawals: [{ target: 'milk', until: null }] }];
    const { text } = await open(api);
    expect(text('not-for-sale')).toContain('BD-0001');
  });
});
