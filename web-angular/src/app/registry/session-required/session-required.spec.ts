import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { Session } from '../session';
import { SessionRequired } from './session-required';

@Component({
  imports: [SessionRequired],
  template: `<form (submit)="submits.set(submits() + 1)">
    <input />
    @if (!session.ready()) {
      <app-session-required what="a payment" />
    }
  </form>`,
})
class Host {
  readonly session = TestBed.inject(Session);
  readonly submits = signal(0);
}

describe('SessionRequired', () => {
  afterEach(() => TestBed.resetTestingModule());

  // Enter and Cmd/Ctrl+Enter submit a form that has no submit button. The form's
  // own handler then reached for provenance that was never set.
  it('turns a submit of its form into the question, until recording is on', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const form = (f.nativeElement as HTMLElement).querySelector('form')!;
    const submit = () => {
      const e = new Event('submit', { bubbles: true, cancelable: true });
      form.dispatchEvent(e);
      return e;
    };
    const { session } = f.componentInstance;

    expect(submit().defaultPrevented).toBe(true);
    expect(f.componentInstance.submits()).toBe(0);
    expect([session.setupOpen(), session.purpose()]).toEqual([true, 'a payment']);

    session.set('direct_entry', 'nadia');
    f.detectChanges();
    submit();
    expect(f.componentInstance.submits()).toBe(1);
    expect(session.setupOpen()).toBe(false);
  });
});
