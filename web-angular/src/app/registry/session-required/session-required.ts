// The stand-in for a write control when no recording session is set.
//
// ---------------------------------------------------------------------------
// WHY THIS EXISTS
// ---------------------------------------------------------------------------
// The shell used to gate the whole router outlet on `session.ready()`, so
// nothing rendered at all until provenance was declared -- not the herd list,
// not a statement, not /check. Every one of those is a pure READ that needs no
// provenance, and being asked to name a transcription source before looking at
// a balance is a toll on the commonest thing anybody does here.
//
// session.ts stated the rule correctly and the code was stricter than the
// prose: "the app REFUSES to show any FORM until both are set". A form. So the
// gate moves to the forms, and this is what stands where the submit control
// would be.
//
// ---------------------------------------------------------------------------
// ONE COMPONENT, TWELVE CALL SITES
// ---------------------------------------------------------------------------
// The same argument identifier-input.ts makes for wording: twelve hand-rolled
// "you need a session" notices would drift, and the one that drifted would be
// the one that let a write through. Here the wording is in one place and the
// only thing a call site chooses is the noun.
//
// It replaces the button rather than disabling it. A disabled submit with no
// explanation is the shape that makes people reload the page looking for the
// bug; and a hidden-but-present submit inside a <form> is still reachable with
// Enter, which is why this is an @if at the call site and not a wrapper that
// projects its content.
//
// ---------------------------------------------------------------------------
// IT ANSWERS FOR THE KEYBOARD TOO
// ---------------------------------------------------------------------------
// Taking the button away does not take Enter or Cmd/Ctrl+Enter away: both still
// submit the form, whose handler then asked for provenance nobody had given and
// showed the operator the thrown error. So while this stands in a form, a
// submit of that form is caught here first and becomes the question it should
// have been. What was typed stays typed.

import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
} from '@angular/core';

import { Session } from "../session";

@Component({
  selector: 'app-session-required',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './session-required.html',
  styleUrl: './session-required.css',
})
export class SessionRequired {
  /**
   * What cannot be saved, as a noun phrase -- "this run", "a payment".
   *
   * Required rather than defaulted to something generic: the prompt appears
   * beside a specific control, and "changes cannot be saved" beside a payment
   * form reads as a fault in the page rather than as a thing to do.
   */
  readonly what = input.required<string>();

  protected readonly session = inject(Session);

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      const form = host.closest('form');
      if (!form) return;
      const ask = (e: Event) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.session.requestSetup(this.what());
      };
      // Capture: ahead of the form's own (submit), which was bound before this.
      form.addEventListener('submit', ask, { capture: true });
      destroyed.onDestroy(() => form.removeEventListener('submit', ask, { capture: true }));
    });
  }
}
