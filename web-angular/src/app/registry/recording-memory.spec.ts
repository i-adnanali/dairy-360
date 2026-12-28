import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { WriteLog } from './after-write';
import { RegistryApi } from './api';
import { FormState } from './form-state';
import { RECORDING_KEY, RecordingMemory } from './recording-memory';
import { RegistryShell } from './registry-shell/registry-shell';
import { Session } from './session';
import { SessionBar } from './session-bar/session-bar';
import { SessionGate } from './session-gate/session-gate';
import { writerDraft } from './writer-draft';

const DB = '/farm/dairy.db';
const OTHER_DB = '/farm/copy.db';
/** 28 Dec 2026, 17:00 at the farm. */
const MONDAY = new Date('2026-12-28T12:00:00Z');
/** 29 Dec 2026, 00:30 at the farm, and still the 28th in UTC. */
const AFTER_MIDNIGHT = new Date('2026-12-28T19:30:00Z');

@Component({ template: '' })
class HalfTypedForm {
  readonly litres = signal('');
  readonly state = new FormState<unknown>();
  readonly writer = writerDraft({ name: 'Fixture form', fields: { litres: this.litres }, states: [this.state] });
}

const flush = () => new Promise((r) => setTimeout(r, 0));

/** The database behind the API: a path, or null while no server answers. */
let database: string | null;

/** A fresh page load, or a new tab: new services, the same browser storage. */
async function openPage() {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: RegistryApi,
        useValue: {
          identifierValues: () => Promise.resolve({ recorded_by: [] }),
          storage: () =>
            Promise.resolve(
              database === null
                ? { info: null, reachable: false }
                : { info: { storage: database, memory: false }, reachable: true },
            ),
        },
      },
    ],
  });
  const bar = TestBed.createComponent(SessionBar);
  bar.detectChanges();
  await flush();
  return {
    bar,
    session: TestBed.inject(Session),
    memory: TestBed.inject(RecordingMemory),
    said: () => TestBed.inject(WriteLog).last(),
  };
}

/** Through the real panel, confirming the database, as the operator does. */
async function start(who = 'adnan', source = 'direct_entry') {
  const f = TestBed.createComponent(SessionGate);
  f.detectChanges(); await flush(); f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  (el.querySelector(`[data-chip="${source}"]`) as HTMLButtonElement).click();
  const input = el.querySelector('[data-role="recorded-by"]') as HTMLInputElement;
  input.value = who; input.dispatchEvent(new Event('input'));
  (el.querySelector('[data-role="acknowledge-target"]') as HTMLInputElement).click();
  f.detectChanges();
  (el.querySelector('[data-role="start"]') as HTMLButtonElement).click(); await flush();
  f.destroy();
}

function halfTyped() {
  const form = TestBed.createComponent(HalfTypedForm);
  form.componentInstance.litres.set('8');
  form.detectChanges();
  return form.componentInstance;
}

/** What this tab sees when another tab changes the shared record. */
async function anotherTab(value: Record<string, unknown> | null) {
  if (value === null) localStorage.removeItem(RECORDING_KEY);
  else localStorage.setItem(RECORDING_KEY, JSON.stringify(value));
  window.dispatchEvent(new StorageEvent('storage', { key: RECORDING_KEY }));
  await flush();
}
const kept = (over: Record<string, unknown> = {}) => ({
  source_form: 'recall', recorded_by: 'zainab', storage: DB, day: '2026-12-28', ...over,
});

beforeEach(() => {
  localStorage.removeItem(RECORDING_KEY);
  database = DB;
  vi.useFakeTimers({ toFake: ['Date'], now: MONDAY });
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.removeItem(RECORDING_KEY);
});

describe('a recording outlives the page it was started on', () => {
  it('a reload or a new tab carries on with the same person and source', async () => {
    await openPage();
    await start('adnan', 'recall');
    const { session, said } = await openPage();
    expect(session.ready()).toBe(true);
    expect(session.provenance()).toEqual({ source_form: 'recall', recorded_by: 'adnan' });
    expect(said()).toBe('Still recording: adnan · Recall');
  });

  it('and is still going after the next page change', async () => {
    await openPage();
    await start();
    const { session, memory } = await openPage();
    halfTyped(); // with nothing typed, a wrongly ended recording would quietly restart
    await memory.check();
    expect(session.ready()).toBe(true);
    expect(session.setupOpen()).toBe(false);
  });

  it('carrying on does not move focus', async () => {
    await openPage();
    await start();
    await new Promise((r) => setTimeout(r, 40)); // Start itself moves focus, a frame later
    const box = document.createElement('input');
    document.body.append(box);
    box.focus();
    await openPage();
    await new Promise((r) => setTimeout(r, 40));
    expect(document.activeElement).toBe(box);
    box.remove();
  });

  it('a page that never recorded starts out browsing', async () => {
    const { session, said } = await openPage();
    expect(session.ready()).toBe(false);
    expect(said()).toBeNull();
  });

  it('waits for the server to say which database it holds', async () => {
    await openPage();
    await start();
    database = null;
    const { session, memory } = await openPage();
    expect(session.ready()).toBe(false);
    database = DB;
    await memory.check();
    expect(session.ready()).toBe(true);
  });

  it.each(['banana', '{}', 'null', JSON.stringify(kept({ source_form: 'guess' })), JSON.stringify(kept({ recorded_by: ' ' }))])(
    'ignores a stored value that is not a recording: %s',
    async (raw) => {
      localStorage.setItem(RECORDING_KEY, raw);
      const { session } = await openPage();
      expect(session.ready()).toBe(false);
    },
  );

  it('without browser storage, recording still works for the page', async () => {
    const { session, memory } = await openPage();
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    try {
      await start();
      await memory.check();
      expect(session.ready()).toBe(true);
    } finally {
      set.mockRestore(); get.mockRestore();
    }
  });
});

describe('Stop ends it everywhere', () => {
  it('a page opened after Stop is browsing', async () => {
    const { bar } = await openPage();
    await start(); bar.detectChanges();
    const el = bar.nativeElement as HTMLElement;
    (el.querySelector('[data-role="change-session"]') as HTMLButtonElement).click(); bar.detectChanges();
    (el.querySelector('[data-role="recording-stop"]') as HTMLButtonElement).click(); await flush();
    const { session } = await openPage();
    expect(session.ready()).toBe(false);
  });

  it('Stop in another tab stops this one, and says so', async () => {
    const { session, said } = await openPage();
    await start();
    await anotherTab(null);
    expect(session.ready()).toBe(false);
    expect(said()).toBe('Recording stopped in another tab.');
  });

  it('but not while this tab holds something unsaved', async () => {
    const { session, memory } = await openPage();
    await start();
    const form = halfTyped();
    await anotherTab(null);
    expect(session.ready()).toBe(true);
    form.litres.set('');
    await memory.check();
    expect(session.ready()).toBe(false);
  });
});

describe('starting or changing in another tab', () => {
  it('starts this one too', async () => {
    const { session } = await openPage();
    await anotherTab(kept());
    expect(session.provenance()).toEqual({ source_form: 'recall', recorded_by: 'zainab' });
  });

  it('never puts what is typed here under the other name', async () => {
    const { session } = await openPage();
    await start('adnan');
    halfTyped();
    await anotherTab(kept());
    expect(session.recordedBy()).toBe('adnan');
  });

  it('a change is followed when nothing is typed here', async () => {
    const { session } = await openPage();
    await start('adnan');
    await anotherTab(kept());
    expect(session.recordedBy()).toBe('zainab');
  });
});

describe('a new farm day ends it', () => {
  it('for a page opened the next day', async () => {
    await openPage();
    await start();
    vi.setSystemTime(AFTER_MIDNIGHT);
    const { session } = await openPage();
    expect(session.ready()).toBe(false);
    expect(localStorage.getItem(RECORDING_KEY)).toBeNull();
  });

  it('for a page left open, and says so', async () => {
    const { session, memory, said } = await openPage();
    await start();
    vi.setSystemTime(AFTER_MIDNIGHT);
    await memory.check();
    expect(session.ready()).toBe(false);
    expect(said()).toBe('Recording ended: a new day has started. Start recording again to save more.');
  });

  it('coming back to the tab is enough to notice', async () => {
    const { session } = await openPage();
    await start();
    vi.setSystemTime(AFTER_MIDNIGHT);
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(session.ready()).toBe(false);
  });

  it('but an entry begun before midnight can still be saved', async () => {
    const { session, memory } = await openPage();
    await start();
    const form = halfTyped();
    vi.setSystemTime(AFTER_MIDNIGHT);
    await memory.check();
    expect(session.ready()).toBe(true);
    form.litres.set('');
    await memory.check();
    expect(session.ready()).toBe(false);
  });

  it('changing the recording after midnight starts a new day', async () => {
    const { session, memory } = await openPage();
    await start();
    vi.setSystemTime(AFTER_MIDNIGHT);
    await start('zainab');
    await memory.check();
    expect(session.recordedBy()).toBe('zainab');
  });
});

describe('a different database ends it', () => {
  it('for a page opened on the other database, and it stays ended', async () => {
    await openPage();
    await start();
    database = OTHER_DB;
    expect((await openPage()).session.ready()).toBe(false);
    database = DB;
    expect((await openPage()).session.ready()).toBe(false);
  });

  it('for a page left open, which asks again as before', async () => {
    const { session, memory } = await openPage();
    await start();
    database = OTHER_DB;
    await memory.check();
    expect(session.ready()).toBe(false);
    expect(session.setupOpen()).toBe(true);
    expect(session.interrupted()).toBe(true);
    expect(localStorage.getItem(RECORDING_KEY)).toBeNull();
  });

  it('a recording carried over from another page still notices the change', async () => {
    await openPage();
    await start();
    const { session, memory } = await openPage();
    expect(session.ready()).toBe(true);
    database = OTHER_DB;
    await memory.check();
    expect(session.ready()).toBe(false);
  });

  it('a server that is briefly down ends nothing', async () => {
    const { session, memory } = await openPage();
    await start();
    database = null;
    await memory.check();
    expect(session.ready()).toBe(true);
    database = DB;
    await memory.check();
    expect(session.ready()).toBe(true);
  });
});

@Component({ template: '<h2>Add an animal</h2>' })
class FormOnlyPage {}

describe('a page that is nothing but a form', () => {
  // jsdom has no scrolling; the shell scrolls a new page to its top.
  beforeEach(() => { HTMLElement.prototype.scrollTo = () => undefined; });

  /** Opened directly, with the server's answer about its database held back. */
  async function openForm() {
    let answer!: () => void;
    const answered = new Promise<void>((r) => (answer = r));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: '',
            component: RegistryShell,
            children: [{ path: 'form', component: FormOnlyPage, data: { writes: true } }],
          },
        ]),
        {
          provide: RegistryApi,
          useValue: {
            identifierValues: () => Promise.resolve({ recorded_by: [] }),
            storage: () => answered.then(() => ({ info: { storage: DB, memory: false }, reachable: true })),
          },
        },
      ],
    });
    const page = await RouterTestingHarness.create('/form');
    page.detectChanges();
    const main = () => page.fixture.nativeElement.querySelector('main') as HTMLElement;
    return {
      gate: () => main().querySelector('[data-role="gate"]'),
      heading: () => main().querySelector('h2')?.textContent?.trim(),
      answer: async () => { answer(); await flush(); page.detectChanges(); await flush(); page.detectChanges(); },
    };
  }

  it('does not ask before it knows whether a recording carries on', async () => {
    localStorage.setItem(RECORDING_KEY, JSON.stringify(kept()));
    const page = await openForm();
    expect(page.gate()).toBeNull();
    await page.answer();
    expect(page.gate()).toBeNull();
    expect(page.heading()).toBe('Add an animal');
  });

  it('asks once it knows there is none', async () => {
    const page = await openForm();
    await page.answer();
    expect(page.gate()).not.toBeNull();
  });
});
