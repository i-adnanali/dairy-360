import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SessionGate } from './session-gate/session-gate';
import { SessionBar } from './session-bar/session-bar';
import { Session } from './session';
import { Target } from './target';
import { RegistryApi } from './api';
import { WriteLog } from './after-write';
import { FormState } from './form-state';
import { writerDraft } from './writer-draft';

@Component({ template: '' })
class HalfTypedForm {
  readonly wage = signal('');
  readonly state = new FormState<unknown>();
  readonly writer = writerDraft({ name: 'Fixture form', fields: { wage: this.wage }, states: [this.state] });
}

function setup(recorded_by: string[] = ['adnan', 'zainab']) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: RegistryApi, useValue: {
        identifierValues: () => Promise.resolve({ observed_by: [], acquired_from: [], sire_ref: [], recorded_by }),
        storage: () => Promise.resolve({ info: { storage: ':memory:', memory: true }, reachable: true }),
      } },
    ],
  });
  const target = TestBed.inject(Target);
  vi.spyOn(target, 'probe').mockResolvedValue(undefined as never);
  vi.spyOn(target, 'probed').mockReturnValue(true);
  vi.spyOn(target, 'pending').mockReturnValue(false);
  vi.spyOn(target, 'kind').mockReturnValue('harness');
  return TestBed.inject(Session);
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('recording panel', () => {
  it('says what is missing instead of a silently disabled Start', async () => {
    setup();
    const f = TestBed.createComponent(SessionGate);
    f.detectChanges(); await flush(); f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-role="start-blocked"]')!.textContent).toContain('Say who is typing and where the records come from');
    (el.querySelector('[data-chip="direct_entry"]') as HTMLButtonElement).click(); f.detectChanges();
    expect(el.querySelector('[data-role="start-blocked"]')!.textContent).toContain('Say who is typing.');
  });

  it('offers names already used, most-used first, as one-tap choices', async () => {
    setup();
    const f = TestBed.createComponent(SessionGate);
    f.detectChanges(); await flush(); f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const names = Array.from(el.querySelectorAll('[aria-label="Names used before"] button')).map((b) => b.textContent!.trim());
    expect(names).toEqual(['adnan', 'zainab']);
    (el.querySelector('[aria-label="Names used before"] button') as HTMLButtonElement).click(); f.detectChanges();
    expect((el.querySelector('[data-role="recorded-by"]') as HTMLInputElement).value).toBe('adnan');
  });

  it('lists Direct entry first, and number keys choose a source outside text fields', async () => {
    setup();
    const f = TestBed.createComponent(SessionGate);
    f.detectChanges(); await flush(); f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-chip]')!.getAttribute('data-chip')).toBe('direct_entry');
    el.querySelector('form')!.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true }));
    f.detectChanges();
    expect(el.querySelector('[data-chip="recall"]')!.getAttribute('aria-checked')).toBe('true');
  });

  it('names the purpose when a form asked for it, and announces the start', async () => {
    const session = setup();
    const f = TestBed.createComponent(SessionGate);
    f.componentRef.setInput('purpose', 'this crop');
    f.detectChanges(); await flush(); f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-role="gate-purpose"]')!.textContent).toContain('To save this crop');
    (el.querySelector('[data-chip="direct_entry"]') as HTMLButtonElement).click();
    const who = el.querySelector('[data-role="recorded-by"]') as HTMLInputElement;
    who.value = 'adnan'; who.dispatchEvent(new Event('input')); f.detectChanges();
    (el.querySelector('[data-role="start"]') as HTMLButtonElement).click(); await flush();
    expect(session.ready()).toBe(true);
    expect(TestBed.inject(WriteLog).last()).toBe('Recording started: adnan · Direct entry');
  });

  it('Cancel emits, so the shell can close the panel', async () => {
    setup();
    const f = TestBed.createComponent(SessionGate);
    const cancelled = vi.fn();
    f.componentInstance.cancelled.subscribe(cancelled);
    f.detectChanges();
    (f.nativeElement.querySelector('[data-role="gate-cancel"]') as HTMLButtonElement).click();
    expect(cancelled).toHaveBeenCalled();
  });
});

describe('recording in the header', () => {
  it('Start recording when idle; a Change / Stop menu while recording', async () => {
    const session = setup();
    const f = TestBed.createComponent(SessionBar);
    f.componentRef.setInput('mode', 'session');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-role="start-session"]')!.textContent).toContain('Start recording');
    session.set('direct_entry', 'adnan'); f.detectChanges();
    const chip = el.querySelector('[data-role="change-session"]') as HTMLButtonElement;
    expect(chip.textContent).toContain('Recording · adnan · Direct entry');
    chip.click(); f.detectChanges();
    (el.querySelector('[data-role="recording-stop"]') as HTMLButtonElement).click(); await flush(); f.detectChanges();
    expect(session.ready()).toBe(false);
    expect(session.setupOpen()).toBe(false);
    expect(el.querySelector('[data-role="start-session"]')).not.toBeNull();
  });

  it('Change reopens the panel without clearing the session', () => {
    const session = setup();
    session.set('recall', 'adnan');
    session.requestSetup('a payment');
    expect(session.purpose()).toBe('a payment');
    session.dismissSetup();
    expect(session.ready()).toBe(true);
    expect(session.purpose()).toBeNull();
  });
});

describe('starting to record with a half-typed form on the page', () => {
  function halfTyped() {
    const form = TestBed.createComponent(HalfTypedForm);
    form.componentInstance.wage.set('100');
    form.detectChanges();
    return form.componentInstance;
  }
  async function submitGate(who: string, source = 'direct_entry') {
    const f = TestBed.createComponent(SessionGate);
    f.detectChanges(); await flush(); f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    (el.querySelector(`[data-chip="${source}"]`) as HTMLButtonElement).click();
    const input = el.querySelector('[data-role="recorded-by"]') as HTMLInputElement;
    input.value = who; input.dispatchEvent(new Event('input')); f.detectChanges();
    (el.querySelector('[data-role="start"]') as HTMLButtonElement).click(); await flush(); f.detectChanges();
  }
  const dialog = () => document.querySelector('[role=dialog]');
  const press = async (role: 'keep-editing' | 'discard-changes') => {
    (document.querySelector(`[data-role="${role}"]`) as HTMLButtonElement).click(); await flush();
  };

  it('the first start keeps what was typed and asks nothing', async () => {
    const session = setup();
    const form = halfTyped();
    session.requestSetup('this pay package');
    await submitGate('tester');
    expect(dialog()).toBeNull();
    expect(session.provenance()).toEqual({ source_form: 'direct_entry', recorded_by: 'tester' });
    expect(form.wage()).toBe('100');
    expect(form.writer.dirty()).toBe(true);
  });

  it('so does a start after Stop, for what was typed while not recording', async () => {
    const session = setup();
    session.set('recall', 'earlier');
    session.stop();
    const form = halfTyped();
    await submitGate('tester');
    expect(dialog()).toBeNull();
    expect(session.recordedBy()).toBe('tester');
    expect(form.wage()).toBe('100');
  });

  it.each([
    ['person', 'another', 'direct_entry'],
    ['source', 'tester', 'recall'],
  ])('changing the %s of an active recording still asks', async (_what, who, source) => {
    const session = setup();
    session.set('direct_entry', 'tester');
    const form = halfTyped();
    await submitGate(who, source);
    expect(dialog()).not.toBeNull();
    await press('keep-editing');
    expect(session.provenance()).toEqual({ source_form: 'direct_entry', recorded_by: 'tester' });
    expect(form.wage()).toBe('100');
    await submitGate(who, source);
    await press('discard-changes');
    expect(session.provenance()).toEqual({ source_form: source, recorded_by: who });
    expect(form.wage()).toBe('');
  });

  it('an unresolved save blocks the start even when nothing is being recorded', async () => {
    const session = setup();
    const form = halfTyped();
    form.state.uncertain.set(true);
    await submitGate('tester');
    expect(dialog()).not.toBeNull();
    expect(document.querySelector('[data-role="discard-changes"]')).toBeNull();
    await press('keep-editing');
    expect(session.ready()).toBe(false);
    expect(form.wage()).toBe('100');
  });

  it('asks when the database changed under the recording: the draft was typed against the old one', async () => {
    const session = setup();
    session.set('direct_entry', 'tester');
    const form = halfTyped();
    session.clear(); // what Target.reprobe() does when the storage changes
    await submitGate('tester');
    expect(dialog()).not.toBeNull();
    await press('keep-editing');
    expect(session.ready()).toBe(false);
    expect(form.wage()).toBe('100');
    await submitGate('tester');
    await press('discard-changes');
    expect(session.ready()).toBe(true);
    expect(form.wage()).toBe('');
  });
});
