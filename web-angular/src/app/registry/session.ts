// Session provenance: source_form and recorded_by, set once and applied to
// every write.
//
// A backfill session is one person entering one kind of source. Retyping both
// on every one of ~35 forms is where transcription errors come from -- and
// defaulting them silently is worse, because a mislabelled provenance column is
// indistinguishable from a correct one.
//
// So: the app REFUSES to show any form until both are set, and shows them
// permanently in the header while they are.
//
// `observed_by` is deliberately NOT here. It is per-row and nullable -- nobody
// observed a purchase record -- and defaulting it to the session person would
// silently claim they witnessed things they were told about. Leaving it blank
// is the cheap path; asserting a witness takes a deliberate act, which is the
// same shape as precision-before-date.
//
// This service holds one tab's recording and persists nothing itself.
// recording-memory.ts carries it across reloads and tabs, and says what ends it.

import { Injectable, computed, signal } from '@angular/core';
import type { SourceForm } from './types';

@Injectable({ providedIn: 'root' })
export class Session {
  readonly sourceForm = signal<SourceForm | null>(null);
  readonly recordedBy = signal<string>('');

  /**
   * Whether the gate is on screen.
   *
   * The gate used to be unavoidable: the shell refused to render ANY route
   * until provenance was set, so browsing the herd, a statement or /check meant
   * declaring a transcription session you were not about to have. The comment
   * above says the app "REFUSES to show any FORM" -- form, not screen -- and
   * the implementation was stricter than the rule it cited.
   *
   * Now reads are free and the gate is requested: by clicking "Start
   * recording", or by reaching for a write control that cannot work without it.
   */
  readonly setupOpen = signal(false);

  /**
   * What the operator was trying to save when they were asked ("this crop"),
   * so the panel can say why it opened. Null when opened from the header.
   */
  readonly purpose = signal<string | null>(null);

  /**
   * True from `clear()` until the next start: a recording was cut off because
   * the database changed under it. Anything still typed was entered for the old
   * database, so the gate must not treat the next start as a first one.
   */
  readonly interrupted = signal(false);

  /** The control that opened the panel: focus goes back there when it closes. */
  private opener: HTMLElement | null = null;

  /** Ask for the gate. Called by SessionRequired and by the session bar. */
  requestSetup(purpose: string | null = null): void {
    const active = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);
    this.opener = active && active !== document.body ? active : null;
    this.purpose.set(purpose);
    this.setupOpen.set(true);
  }

  dismissSetup(): void {
    this.setupOpen.set(false);
    this.purpose.set(null);
    this.restoreFocus();
  }

  /**
   * Stop recording: back to browsing. Every write control turns back into its
   * "Start recording" prompt. The panel is NOT reopened -- unlike Change, the
   * intent here is to stop.
   */
  stop(): void {
    this.sourceForm.set(null);
    this.recordedBy.set('');
    this.setupOpen.set(false);
    this.purpose.set(null);
    setTimeout(() => requestAnimationFrame(() => focusRecordingControl(null)), 0);
  }

  /** Carry on with a recording started on another page load or tab. Never moves focus. */
  resume(form: SourceForm, who: string): void {
    if (this.setupOpen()) {
      // The question on screen has just been answered elsewhere: close it.
      this.set(form, who);
      return;
    }
    this.sourceForm.set(form);
    this.recordedBy.set(who);
    this.interrupted.set(false);
  }

  /** Recording ended without anybody pressing Stop here. Never moves focus. */
  end(): void {
    this.sourceForm.set(null);
    this.recordedBy.set('');
  }

  private restoreFocus(): void {
    const el = this.opener;
    this.opener = null;
    // After the next render: while the panel is open the header and page are
    // inert, and an inert element silently refuses focus.
    // When the opener is gone (Start became the Recording chip), the header's
    // recording control takes it, so the caret never drops to <body>.
    setTimeout(() => requestAnimationFrame(() => focusRecordingControl(el)), 0);
  }

  readonly ready = computed(
    () => this.sourceForm() !== null && this.recordedBy().trim().length > 0,
  );

  set(form: SourceForm, who: string): void {
    this.sourceForm.set(form);
    this.recordedBy.set(who.trim());
    this.interrupted.set(false);
    this.setupOpen.set(false);
    this.purpose.set(null);
    this.restoreFocus();
  }

  clear(): void {
    this.interrupted.set(true);
    this.sourceForm.set(null);
    this.recordedBy.set('');
    // Re-opened, not merely cleared: "Change" is a deliberate act with an
    // intent behind it, and clearing without offering the form back would drop
    // the operator onto a screen whose write controls had all just vanished.
    this.setupOpen.set(true);
  }

  /** The provenance fields every write body needs. Throws if not ready. */
  provenance(): { source_form: SourceForm; recorded_by: string } {
    const form = this.sourceForm();
    const who = this.recordedBy().trim();
    if (form === null || who.length === 0) {
      throw new Error('session provenance is not set -- no form should have been reachable');
    }
    return { source_form: form, recorded_by: who };
  }
}

function focusRecordingControl(preferred: HTMLElement | null): void {
  if (typeof document === 'undefined') return;
  const target =
    preferred && preferred.isConnected
      ? preferred
      : document.querySelector<HTMLElement>('[data-role="change-session"], [data-role="start-session"]');
  target?.focus({ preventScroll: true });
}
