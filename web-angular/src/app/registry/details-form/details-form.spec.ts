// Correcting an animal's own details, driven through the real HttpClient
// against HttpTestingController, as calving-form.spec.ts does.

import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withFetch } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { DetailsForm } from './details-form';
import { Session } from '../session';
import type { AnimalDetail, TimelineEvent } from '../types';

const URL = '/api/registry/animals/BD-0007/correction';

const arrival = (payload: object = {}): TimelineEvent => ({
  id: 'aevt_1', type: 'acquired', occurred_on: '2019-03-01', occurred_time: null, date_precision: 'month',
  payload: { from: 'Bazaar', estimated_birth_on: '2016-01-01', estimated_birth_precision: 'estimated', ...payload },
  source_form: 'recall', source_ref: null, observed_by: null, recorded_by: 'someone',
  recorded_at: '2026-01-01T00:00:00Z', supersedes_id: null, override_checks: [], override_reason: null,
  superseded_by_id: null, effective: true,
});
const birth = (payload: object): TimelineEvent => ({
  ...arrival(), type: 'birth', occurred_on: '2023-05-10', date_precision: 'day',
  payload: { sex: 'female', sire_ref: null, outcome: 'live', dam_id: null, calving_event_id: null, ...payload },
});

function detail(event: TimelineEvent): AnimalDetail {
  return {
    animal: { id: 'BD-0007', name: 'Kali', sex: 'female', species: 'buffalo', origin: event.type === 'birth' ? 'born_on_farm' : 'acquired', post_no: null, tag_no: 'PK-1' },
    status: null, events: [event], reproduction: null, reproduction_notes: [], breeding_tasks: [], breeding_entry: true,
  } as unknown as AnimalDetail;
}

async function mount(event: TimelineEvent, saved = vi.fn()) {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(withFetch()), provideHttpClientTesting(), provideRouter([])],
  });
  TestBed.inject(Session).set('recall', 'someone');
  const f = TestBed.createComponent(DetailsForm);
  f.componentRef.setInput('detail', detail(event));
  f.componentRef.setInput('saved', saved);
  const settle = async () => {
    f.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    await f.whenStable();
    f.detectChanges();
  };
  await settle();
  const el = f.nativeElement as HTMLElement;
  const type = async (role: string, text: string) => {
    const i = el.querySelector(role) as HTMLInputElement;
    i.value = text;
    i.dispatchEvent(new Event('input'));
    await settle();
  };
  const save = () => (el.querySelector('[data-role="submit"]') as HTMLButtonElement).click();
  return { el, settle, type, save, saved, http: TestBed.inject(HttpTestingController) };
}

const text = (el: Element | null) => (el as HTMLInputElement | null)?.value;

describe('DetailsForm', () => {
  it('opens on what is recorded, at the precision it was recorded to', async () => {
    const { el } = await mount(arrival());
    expect(text(el.querySelector('[data-role="name"]'))).toBe('Kali');
    expect(text(el.querySelector('[data-role="tag_no"]'))).toBe('PK-1');
    expect(text(el.querySelector('[data-role="origin"] [data-role="date-text"]'))).toBe('Mar 2019');
    expect(text(el.querySelector('[data-role="birth"] [data-role="date-text"]'))).toBe('2016');
    expect(el.querySelector('[data-role="sex-group"] [aria-checked="true"]')?.getAttribute('data-chip')).toBe('female');
  });

  it('sends only what changed, with the reason and who recorded it', async () => {
    const { type, save, http } = await mount(arrival());
    await type('[data-role="name"]', 'Kaali');
    await type('[data-role="tag_no"]', '');
    await type('[data-role="reason"]', 'spelt wrong');
    save();
    expect(http.expectOne(URL).request.body).toEqual({
      name: 'Kaali', tag_no: null, reason: 'spelt wrong',
      source_form: 'recall', recorded_by: 'someone',
    });
  });

  it('sends a changed arrival date with its precision, and a cleared birth date as null', async () => {
    const { type, save, http } = await mount(arrival());
    await type('[data-role="origin"] [data-role="date-text"]', '14 Jun 2019');
    await type('[data-role="birth"] [data-role="date-text"]', '');
    save();
    const body = http.expectOne(URL).request.body;
    expect(body).toMatchObject({ origin_on: '2019-06-14', origin_precision: 'day', birth_on: null });
    expect(body).not.toHaveProperty('name');
  });

  it('will not save until something has changed', async () => {
    const { el, type } = await mount(arrival());
    const button = el.querySelector('[data-role="submit"]') as HTMLButtonElement;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await type('[data-role="post_no"]', '3');
    expect(button.getAttribute('aria-disabled')).not.toBe('true');
  });

  it("sends a calf's birth date to its mother's calving instead of offering it here", async () => {
    const { el } = await mount(birth({ dam_id: 'BD-0001', calving_event_id: 'aevt_9' }));
    expect(el.querySelector('[data-role="origin"]')).toBeNull();
    const link = el.querySelector('[data-role="birth-from-calving"] a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/animals/BD-0001?tab=correct');
  });

  it('an animal born here with no known mother has one date, its birth', async () => {
    const { el } = await mount(birth({}));
    expect(el.querySelector('[data-role="origin"]')?.textContent).toContain('born');
    expect(el.querySelector('[data-role="birth"]')).toBeNull();
  });

  it("shows the server's refusal on the field it names", async () => {
    const { el, type, save, http, settle, saved } = await mount(arrival());
    await type('[data-role="origin"] [data-role="date-text"]', '2025');
    save();
    http.expectOne(URL).flush({ error: 'event_before_origin', field: 'origin_on', message: 'Too late.' }, { status: 400, statusText: 'Bad Request' });
    await settle();
    expect(el.querySelector('[data-role="origin"] [data-role="error"]')?.textContent).toContain('Too late.');
    expect(saved).not.toHaveBeenCalled();
  });

  it('hands the corrected record back', async () => {
    const { type, save, http, settle, saved } = await mount(arrival());
    await type('[data-role="name"]', 'Kaali');
    save();
    const animal = detail(arrival());
    http.expectOne(URL).flush({ note_event_id: 'aevt_2', animal });
    await settle();
    expect(saved).toHaveBeenCalledWith(animal);
  });
});
