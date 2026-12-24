import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AnimalDetailView } from './animal-detail';
import { RegistryApi } from '../api';
import { DraftRegistry } from '../draft-registry';
import { Session } from '../session';
import type { AnimalDetail } from '../types';

const tick = async (f: any) => {
  f.detectChanges();
  await f.whenStable();
  f.detectChanges();
};

function detail(extra: Record<string, unknown> = {}): AnimalDetail {
  return {
    animal: { id: 'BD-0001', name: 'Noori', sex: 'female', species: 'buffalo', origin: 'born_on_farm', post_no: null, tag_no: null },
    status: { animal_id: 'BD-0001', status: 'lactating', parity: 1, birth_on: '2020-01-01', birth_precision: 'day', open_lactation_id: null },
    events: [],
    reproduction: null,
    reproduction_notes: [],
    breeding_tasks: [],
    breeding_entry: true,
    ...extra,
  } as AnimalDetail;
}

/** A female that has left the herd: the server sends a null view and closes entry. */
function departed(extra: Record<string, unknown> = {}): AnimalDetail {
  const d = detail({ reproduction: null, breeding_entry: false, ...extra });
  d.status = { ...d.status!, status: 'departed' };
  return d;
}

const view = {
  state: 'window', basis: 'inferred', as_of: '2026-11-16',
  service: { event_id: 'e1', service_type: 'ai', occurred_on: '2026-02-01', date_precision: 'day', exposure_days: null },
  services_in_case: 1, ambiguous_attribution: false,
  conception_earliest: '2026-02-01', conception_latest: '2026-02-01', day_min: 288, day_max: 288,
  window: { opens_on: '2026-11-13', closes_on: '2026-12-23' }, latest_check: null,
};

async function mount(d: AnimalDetail) {
  return (await mountFixture(() => d)).nativeElement as HTMLElement;
}

async function mountFixture(
  byId: (id: string) => AnimalDetail,
  health: { tasks: unknown[]; withdrawals: unknown[] } = { tasks: [], withdrawals: [] },
) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: RegistryApi,
        useValue: {
          animal: vi.fn(async (id: string) => byId(id)),
          list: vi.fn(async () => ({ items: [] })),
          healthGet: vi.fn(async () => health),
          identifierValues: vi.fn(async () => ({ observed_by: [], acquired_from: [], sire_ref: [] })),
        },
      },
    ],
  });
  const f = TestBed.createComponent(AnimalDetailView);
  f.componentRef.setInput('id', 'BD-0001');
  await tick(f);
  await tick(f);
  return f;
}

describe('AnimalDetailView reproduction badge', () => {
  it('draws no reproduction badge when reproduction is null', async () => {
    const el = await mount(detail({ reproduction: null }));
    expect(el.querySelector('[data-role="serial"]')).not.toBeNull();
    expect(el.querySelector('[data-role="reproduction"]')).toBeNull();
    expect(el.querySelector('[data-role="reproduction-basis"]')).toBeNull();
  });
  it('draws the state and its basis when a view is present', async () => {
    const el = await mount(detail({ reproduction: view }));
    const badge = el.querySelector('[data-role="reproduction"]');
    expect(badge?.textContent).toContain('Calving window');
    expect(el.querySelector('[data-role="reproduction-basis"]')?.textContent).toContain('worked out');
  });
});

async function openBreeding(el: HTMLElement): Promise<HTMLElement> {
  (el.querySelector('[data-tab="breeding"]') as HTMLButtonElement).click();
  await new Promise((r) => setTimeout(r));
  TestBed.inject(ApplicationRef).tick();
  return el.querySelector('[data-role="breeding-tab"]') as HTMLElement;
}

describe('AnimalDetailView Breeding tab', () => {
  it('no Breeding tab for a male', async () => {
    const d = detail({ reproduction: null });
    d.animal.sex = 'male';
    const el = await mount(d);
    expect(el.querySelector('[data-tab="events"]')).not.toBeNull();
    expect(el.querySelector('[data-tab="breeding"]')).toBeNull();
  });
  it('the tab says no service when the view is null', async () => {
    const tab = await openBreeding(await mount(detail({ reproduction: null })));
    expect(tab.querySelector('[data-role="no-service"]')?.textContent).toContain('No service recorded.');
  });
  it('the tab shows the pregnancy', async () => {
    const tab = await openBreeding(await mount(detail({ reproduction: view })));
    const text = tab.textContent ?? '';
    expect(text).toContain('Calving window');
    expect(text).toContain('worked out');
    expect(text).toContain('Day 288');
  });
  it('the tab and its form show for any current female, with no closed note', async () => {
    // BD-0042 stands for any female in the herd: there is no list of animals.
    const d = detail({ reproduction: null });
    d.animal = { ...d.animal, id: 'BD-0042', name: null };
    const tab = await openBreeding(await mount(d));
    expect(tab.querySelector('app-breeding-form')).not.toBeNull();
    expect(tab.querySelector('[data-role="entry-closed"]')).toBeNull();
  });
  it('a female that has left the herd keeps the tab, with no form and a note saying why', async () => {
    const tab = await openBreeding(await mount(departed()));
    expect(tab.querySelector('app-breeding-form')).toBeNull();
    // Her view is null because she left, not because she was never served.
    expect(tab.querySelector('[data-role="no-service"]')).toBeNull();
    expect(tab.querySelector('[data-role="entry-closed"]')?.textContent?.trim()).toBe(
      'She has left the herd, so breeding entry is closed here. Her services stay on the Timeline.',
    );
    expect(tab.textContent).not.toContain('pilot');
  });
  it('an inferred loss offers Record a loss, which opens an empty loss form', async () => {
    const lost = { ...view, state: 'lost', basis: 'inferred', window: null };
    const tab = await openBreeding(await mount(detail({ reproduction: lost, breeding_entry: true })));
    const button = tab.querySelector('[data-role="record-loss"]') as HTMLButtonElement;
    expect(button?.textContent?.trim()).toBe('Record a loss');
    button.click();
    await new Promise((r) => setTimeout(r));
    TestBed.inject(ApplicationRef).tick();
    const form = tab.querySelector('app-breeding-form') as HTMLElement;
    expect(form.querySelector('[data-chip="abortion"]')?.getAttribute('aria-checked')).toBe('true');
    // Nothing prefilled: the date is empty.
    expect((form.querySelector('app-precision-date [data-role="date-text"]') as HTMLInputElement).value).toBe('');
  });
  it('Record a loss reopens the form on a loss after the kind was changed', async () => {
    const lost = { ...view, state: 'lost', basis: 'inferred', window: null };
    const tab = await openBreeding(await mount(detail({ reproduction: lost, breeding_entry: true })));
    const press = async (sel: string) => {
      (tab.querySelector(sel) as HTMLButtonElement).click();
      await new Promise((r) => setTimeout(r));
      TestBed.inject(ApplicationRef).tick();
    };
    await press('[data-role="record-loss"]');
    await press('app-breeding-form [data-chip="heat_observed"]');
    expect(tab.querySelector('app-breeding-form [data-chip="abortion"]')?.getAttribute('aria-checked')).toBe('false');
    // The kind change is an unsaved change: the prompt is answered "discard".
    const request = vi.spyOn(TestBed.inject(DraftRegistry), 'request').mockResolvedValue(true);
    await press('[data-role="record-loss"]');
    expect(request).toHaveBeenCalled();
    expect(tab.querySelector('app-breeding-form [data-chip="abortion"]')?.getAttribute('aria-checked')).toBe('true');
  });
  it('no Record a loss when the loss is observed, or when entry is closed', async () => {
    const observed = await openBreeding(await mount(detail({ reproduction: { ...view, state: 'lost', basis: 'observed', window: null }, breeding_entry: true })));
    expect(observed.querySelector('[data-role="record-loss"]')).toBeNull();
    TestBed.resetTestingModule();
    const closed = await openBreeding(await mount(detail({ reproduction: { ...view, state: 'lost', basis: 'inferred', window: null }, breeding_entry: false })));
    expect(closed.querySelector('[data-role="record-loss"]')).toBeNull();
  });
  it('the tab shows each derived note under the pregnancy', async () => {
    const tab = await openBreeding(
      await mount(detail({
        reproduction: view,
        reproduction_notes: [{ code: 'wide_window', text: 'The calving window is wider because the service date is known to the month only.' }],
      })),
    );
    const notes = [...tab.querySelectorAll('[data-role="note"]')];
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toContain('The calving window is wider because the service date is known to the month only.');
    expect(notes[0].querySelector('[appQualifier]')).not.toBeNull();
    expect(tab.querySelector('[data-role="this-pregnancy"] ~ [data-role="note"]')).not.toBeNull();
  });
  it('a month-wide service says it is a range', async () => {
    const tab = await openBreeding(
      await mount(detail({ reproduction: { ...view, conception_latest: '2026-02-28' }, breeding_entry: false })),
    );
    const note = tab.querySelector('[data-role="range-note"]')?.textContent ?? '';
    expect(note).toContain('1 Feb 2026');
    expect(note).toContain('28 Feb 2026');
  });
  it('the tab order is the mockup\'s', async () => {
    const el = await mount(detail({ reproduction: null }));
    const labels = [...el.querySelectorAll('[data-tab]')].map((b) => b.textContent?.trim());
    expect(labels).toEqual(['Timeline', 'Breeding', 'Add an event', 'Correct details', 'Correct a calving']);
  });
  it('offers the details correction for a male and a departed animal too', async () => {
    const bull = departed({ events: [] });
    bull.animal = { ...bull.animal, sex: 'male' };
    const el = await mount(bull);
    (el.querySelector('[data-tab="details"]') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r));
    TestBed.inject(ApplicationRef).tick();
    expect(el.querySelector('app-details-form')).not.toBeNull();
  });
  it('falls back to Timeline when the next animal has no Breeding tab', async () => {
    const bull = detail({ reproduction: null });
    bull.animal = { ...bull.animal, id: 'BD-0002', sex: 'male' };
    const f = await mountFixture((id) => (id === 'BD-0002' ? bull : detail({ reproduction: view, breeding_entry: false })));
    const el = f.nativeElement as HTMLElement;
    expect(await openBreeding(el)).not.toBeNull();
    f.componentRef.setInput('id', 'BD-0002');
    await tick(f);
    await tick(f);
    expect(el.querySelector('[data-role="serial"]')?.textContent).toContain('BD-0002');
    expect(el.querySelector('[data-role="breeding-tab"]')).toBeNull();
    const timeline = el.querySelector('[data-tab="events"]');
    expect(timeline?.getAttribute('aria-selected')).toBe('true');
    expect(timeline?.getAttribute('tabindex')).toBe('0');
  });
});

describe('AnimalDetailView open breeding tasks', () => {
  it('lists a breeding task under "Open for this animal", linked to Breeding', async () => {
    const el = await mount(detail({
      reproduction: view, breeding_entry: false, reproduction_notes: [],
      breeding_tasks: [{ kind: 'calving_watch', animal_id: 'BD-0001', standing: 'due', day_min: 288, day_max: 288, red_from: 319, red_on: '2026-12-17' }],
    }));
    const open = el.querySelector('[data-role="open-now"]');
    expect(open).not.toBeNull();
    const row = open!.querySelector('[data-role="open-breeding-task"]')!;
    expect(row.textContent).toContain('Calving watch');
    expect(row.closest('.open-item')!.querySelector('[appBadge]')!.textContent).toContain('Due');
    const link = [...open!.querySelectorAll('a')].find((a) => a.textContent?.includes('Open in Breeding'));
    expect(link?.getAttribute('href')).toBe('/animals/breeding?animal=BD-0001');
    expect(open!.textContent).not.toContain('Open in Health');
  });
  it('lists the breeding row after the health row, each with its own link', async () => {
    const f = await mountFixture(
      () => detail({
        reproduction: view, breeding_entry: false, reproduction_notes: [],
        breeding_tasks: [{ kind: 'calving_watch', animal_id: 'BD-0001', standing: 'due', day_min: 288, day_max: 288, red_from: 319, red_on: '2026-12-17' }],
      }),
      { tasks: [{ id: 't1', kind: 'administration', standing: 'due', animal_id: 'BD-0001', instructions: 'Vaccine' }], withdrawals: [] },
    );
    // The health board is a second, optional read: let it land.
    await tick(f);
    const open = (f.nativeElement as HTMLElement).querySelector('[data-role="open-now"]')!;
    const health = open.querySelector('[data-role="open-task"]')!;
    const breeding = open.querySelector('[data-role="open-breeding-task"]')!;
    expect(health.textContent).toContain('Vaccine');
    expect(breeding.textContent).toContain('Calving watch');
    expect(health.compareDocumentPosition(breeding) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const links = [...open.querySelectorAll('a')].map((a) => a.textContent?.trim());
    expect(links).toContain('Open in Health');
    expect(links).toContain('Open in Breeding');
  });
  it('draws no open section when there are no breeding tasks and nothing from health', async () => {
    const el = await mount(detail({ reproduction: view, breeding_entry: false, breeding_tasks: [] }));
    expect(el.querySelector('[data-role="open-now"]')).toBeNull();
  });
});

describe('AnimalDetailView opened on a tab', () => {
  async function open(url: string, d: AnimalDetail) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'animals/:id', component: AnimalDetailView }], withComponentInputBinding()),
        {
          provide: RegistryApi,
          useValue: {
            animal: vi.fn(async () => d),
            list: vi.fn(async () => ({ items: [] })),
            healthGet: vi.fn(async () => ({ tasks: [], withdrawals: [] })),
            identifierValues: vi.fn(async () => ({ observed_by: [], acquired_from: [], sire_ref: [] })),
          },
        },
      ],
    });
    const h = await RouterTestingHarness.create(url);
    await tick(h.fixture);
    await tick(h.fixture);
    return h.fixture.nativeElement as HTMLElement;
  }
  afterEach(() => TestBed.resetTestingModule());

  it('opens the tab ?tab= names (the Breeding page\'s Record dry-off)', async () => {
    const el = await open('/animals/BD-0001?tab=add-event', detail());
    expect(el.querySelector('[data-tab="add-event"]')!.getAttribute('aria-selected')).toBe('true');
    expect(el.querySelector('app-event-form')).not.toBeNull();
  });

  it('falls back to Timeline for a tab this animal does not offer, or no such tab', async () => {
    // A male offers no Breeding tab (the female-only rule).
    const bull = detail();
    bull.animal = { ...bull.animal, sex: 'male' };
    const el = await open('/animals/BD-0001?tab=breeding', bull);
    expect(el.querySelector('[data-tab="events"]')!.getAttribute('aria-selected')).toBe('true');
  });
});

describe('AnimalDetailView Correct from the Timeline', () => {
  const service = {
    id: 'aevt_service', type: 'insemination', occurred_on: '2026-11-13', occurred_time: null,
    date_precision: 'day', payload: { service_type: 'ai', exposure_days: null }, source_form: 'recall',
    source_ref: null, observed_by: 'Bashir', recorded_by: 'adnan', recorded_at: '2026-11-13T06:40:00.000Z',
    supersedes_id: null, override_checks: [], override_reason: null, superseded_by_id: null, effective: true,
  };
  const calving = { ...service, id: 'aevt_calving', type: 'calving', payload: { calf_id: 'BD-0002' } };
  const flush = async (f: any) => {
    await new Promise((r) => setTimeout(r));
    TestBed.inject(ApplicationRef).tick();
    await f.whenStable();
    f.detectChanges();
  };

  it('a breeding row offers Correct, a calving row does not', async () => {
    const el = await mount(detail({ events: [service, calving] }));
    expect(el.querySelector('[data-event="aevt_service"] [data-role="correct"]')).not.toBeNull();
    expect(el.querySelector('[data-event="aevt_calving"] [data-role="correct"]')).toBeNull();
  });

  it('no Correct when breeding entry is closed', async () => {
    const el = await mount(departed({ events: [service] }));
    expect(el.querySelector('[data-role="correct"]')).toBeNull();
  });

  it('Correct opens the Breeding tab\'s form on that event, prefilled and locked', async () => {
    const f = await mountFixture(() => detail({ events: [service] }));
    const el = f.nativeElement as HTMLElement;
    (el.querySelector('[data-event="aevt_service"] [data-role="correct"]') as HTMLButtonElement).click();
    await flush(f);
    await flush(f);
    expect(el.querySelector('[data-tab="breeding"]')?.getAttribute('aria-selected')).toBe('true');
    const form = el.querySelector('app-breeding-form') as HTMLElement;
    expect(form.querySelector('[data-role="correcting"]')?.textContent?.trim()).toBe(
      'Correcting the service of 13 Nov 2026. The original stays on her record.',
    );
    const kinds = [...form.querySelectorAll('[data-role="breeding-kind-group"] [data-chip]')];
    expect(kinds.map((c) => c.getAttribute('data-chip'))).toEqual(['insemination']);
    expect(form.querySelector('[data-chip="ai"]')?.getAttribute('aria-checked')).toBe('true');
    expect((form.querySelector('app-precision-date [data-role="date-text"]') as HTMLInputElement).value).toBe('13 Nov 2026');
    expect((form.querySelector('[data-role="observed_by"]') as HTMLInputElement).value).toBe('Bashir');
    // Opening on the event is where the form starts, not an unsaved change.
    expect(TestBed.inject(DraftRegistry).hasChanges()).toBe(false);
  });

  it('after Save correction the Timeline shows the correcting row and the original as replaced', async () => {
    const f = await mountFixture(() => detail({ events: [service] }));
    const el = f.nativeElement as HTMLElement;
    TestBed.inject(Session).set('recall', 'adnan');
    const after = detail({
      events: [
        { ...service, effective: false, superseded_by_id: 'aevt_fixed' },
        { ...service, id: 'aevt_fixed', occurred_on: '2026-11-14', supersedes_id: 'aevt_service' },
      ],
    });
    const record = vi.fn(async () => ({ event_id: 'aevt_fixed', animal: after }));
    (TestBed.inject(RegistryApi) as unknown as Record<string, unknown>)['recordBreedingEvent'] = record;
    (el.querySelector('[data-event="aevt_service"] [data-role="correct"]') as HTMLButtonElement).click();
    await flush(f);
    await flush(f);
    const submit = el.querySelector('app-breeding-form [data-role="submit"]') as HTMLButtonElement;
    expect(submit.textContent?.trim()).toBe('Save correction');
    submit.click();
    await flush(f);
    await flush(f);
    expect((record.mock.calls[0] as unknown[])[0]).toMatchObject({ supersedes_id: 'aevt_service' });
    expect(el.querySelector('[data-tab="events"]')?.getAttribute('aria-selected')).toBe('true');
    expect(el.querySelector('[data-event="aevt_service"]')?.getAttribute('data-effective')).toBe('false');
    expect(el.querySelector('[data-event="aevt_service"] [data-role="superseded-badge"]')).not.toBeNull();
    expect(el.querySelector('[data-event="aevt_fixed"] [data-role="correction-note"]')).not.toBeNull();
    expect(el.querySelector('[data-event="aevt_fixed"] [data-role="correct"]')).not.toBeNull();
  });

  it('a plain save after a finished correction sends no supersedes_id', async () => {
    const f = await mountFixture(() => detail({ events: [service] }));
    const el = f.nativeElement as HTMLElement;
    TestBed.inject(Session).set('recall', 'adnan');
    const after = detail({
      events: [
        { ...service, effective: false, superseded_by_id: 'aevt_fixed' },
        { ...service, id: 'aevt_fixed', supersedes_id: 'aevt_service' },
      ],
    });
    const record = vi.fn(async () => ({ event_id: 'aevt_next', animal: after }));
    (TestBed.inject(RegistryApi) as unknown as Record<string, unknown>)['recordBreedingEvent'] = record;
    (el.querySelector('[data-event="aevt_service"] [data-role="correct"]') as HTMLButtonElement).click();
    await flush(f);
    await flush(f);
    (el.querySelector('app-breeding-form [data-role="submit"]') as HTMLButtonElement).click();
    await flush(f);
    await flush(f);
    expect((record.mock.calls[0] as unknown[])[0]).toMatchObject({ supersedes_id: 'aevt_service' });

    (el.querySelector('[data-tab="breeding"]') as HTMLButtonElement).click();
    await flush(f);
    await flush(f);
    const form = el.querySelector('app-breeding-form') as HTMLElement;
    expect(form.querySelector('[data-role="correcting"]')).toBeNull();
    const press = async (sel: string) => {
      (form.querySelector(sel) as HTMLButtonElement).click();
      await flush(f);
    };
    await press('[data-chip="heat_observed"]');
    await press('[data-chip="mucus"]');
    const date = form.querySelector('app-precision-date [data-role="date-text"]') as HTMLInputElement;
    date.value = '15 Nov 2026';
    date.dispatchEvent(new Event('input'));
    await flush(f);
    await press('[data-role="submit"]');
    await flush(f);
    expect(record).toHaveBeenCalledTimes(2);
    const second = (record.mock.calls[1] as unknown[])[0] as Record<string, unknown>;
    expect(second['type']).toBe('heat_observed');
    expect('supersedes_id' in second).toBe(false);
  });
});
