// The recording, remembered across page loads and tabs of this browser.
//
// ---------------------------------------------------------------------------
// WHY IT IS REMEMBERED NOW
// ---------------------------------------------------------------------------
// It used to end with the page, so that a remembered `recorded_by` could not
// put a second person's entries under the first. In real use one person types,
// and the cost landed on them: every refresh, and every link opened in a new
// tab, asked the whole question again in the middle of a day's entries.
//
// ---------------------------------------------------------------------------
// WHAT ENDS IT INSTEAD
// ---------------------------------------------------------------------------
//   Stop            in any tab, for every tab.
//   A new farm day  yesterday's "Direct entry" must not label today's recall.
//   Another database  the operator confirmed ONE database by its name. The
//                   harness and the real server share an origin, so the name is
//                   kept with the recording and compared before it is used.
//
// While a server has not said which database it holds, nothing is resumed.
//
// ---------------------------------------------------------------------------
// WHAT IT NEVER DOES
// ---------------------------------------------------------------------------
// Change the person or source under something half-typed, or take the recording
// away from it. A tab with unsaved entries keeps the recording they were typed
// under, and follows the shared one once they are saved or discarded.

import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { WriteLog } from './after-write';
import { DraftRegistry } from './draft-registry';
import { SOURCE_FORMS } from './feed-format';
import { Session } from './session';
import { Target } from './target';
import { farmToday } from './today';
import type { SourceForm } from './types';

export const RECORDING_KEY = 'dairy360.recording';

interface Kept {
  source_form: SourceForm;
  recorded_by: string;
  /** The database's own name for itself, as confirmed when recording started. */
  storage: string;
  /** The farm day it was started on. */
  day: string;
}

@Injectable({ providedIn: 'root' })
export class RecordingMemory {
  private readonly session = inject(Session);
  private readonly target = inject(Target);
  private readonly drafts = inject(DraftRegistry);
  private readonly writeLog = inject(WriteLog);

  /**
   * False until this page has found out whether a recording carries on, so a
   * form-only page does not flash the question at someone already recording.
   */
  readonly settled = signal(false);

  /**
   * The shared recording this tab is on. Null when it is not recording, and
   * when the browser would not store it: then it lasts as long as the page.
   */
  private mine: Kept | null = null;

  /** Recording started or changed here. */
  remember(): void {
    const storage = this.target.storage();
    this.mine = null;
    const source_form = this.session.sourceForm();
    if (storage === null || source_form === null) {
      drop();
      return;
    }
    const kept: Kept = { source_form, recorded_by: this.session.recordedBy(), storage, day: farmToday() };
    try {
      localStorage.setItem(RECORDING_KEY, JSON.stringify(kept));
      this.mine = kept;
    } catch {
      // Storage blocked. The recording still works, for this page only.
    }
  }

  /** Recording stopped here, so it stops in every tab. */
  forget(): void {
    this.mine = null;
    drop();
  }

  /** Follow other tabs, and notice midnight in a tab nobody navigates. */
  watch(destroyRef: DestroyRef): void {
    const changed = (e: StorageEvent) => {
      // A null key is the whole storage being cleared.
      if (e.key === RECORDING_KEY || e.key === null) void this.check();
    };
    const day = () => {
      if (this.mine && this.mine.day !== farmToday()) void this.check();
    };
    window.addEventListener('storage', changed);
    window.addEventListener('focus', day);
    const timer = setInterval(day, 60_000);
    destroyRef.onDestroy(() => {
      window.removeEventListener('storage', changed);
      window.removeEventListener('focus', day);
      clearInterval(timer);
    });
  }

  /**
   * Ask the server which database it holds, then settle this tab.
   *
   * Always asked first: judging the shared recording against a stale answer
   * would let one tab throw away what another has just started.
   */
  async check(): Promise<void> {
    await this.target.reprobe();
    this.settle();
    this.settled.set(true);
  }

  private settle(): void {
    const here = this.target.storage();
    let kept = read();
    if (kept && (kept.day !== farmToday() || (here !== null && kept.storage !== here))) {
      drop();
      kept = null;
    }
    if (kept === null) this.follow();
    else if (here !== null) this.resume(kept);
  }

  /** The shared recording is gone: end this tab's, unless something is unsaved. */
  private follow(): void {
    if (this.mine === null) return;
    if (this.session.ready()) {
      if (this.drafts.hasChanges()) return;
      const newDay = this.mine.day !== farmToday();
      this.session.end();
      this.writeLog.announce(
        newDay
          ? 'Recording ended: a new day has started. Start recording again to save more.'
          : 'Recording stopped in another tab.',
      );
    }
    this.mine = null;
  }

  private resume(kept: Kept): void {
    const same =
      this.session.sourceForm() === kept.source_form && this.session.recordedBy() === kept.recorded_by;
    if (!same) {
      // The same test the panel makes: entries typed under one name are not
      // saved under another, and a pending save blocks every start.
      const replacing = this.session.ready() || this.session.interrupted();
      if (this.drafts.hasChanges((p) => replacing || p.pending())) return;
      this.target.enter();
      this.session.resume(kept.source_form, kept.recorded_by);
      this.writeLog.announce(`Still recording: ${kept.recorded_by} · ${SOURCE_FORMS[kept.source_form]}`);
    }
    this.mine = kept;
  }
}

function drop(): void {
  try {
    localStorage.removeItem(RECORDING_KEY);
  } catch {
    // Storage blocked: nothing was kept there either.
  }
}

/** Checked, not cast: anybody can put anything in localStorage. */
function read(): Kept | null {
  try {
    const v = JSON.parse(localStorage.getItem(RECORDING_KEY) ?? 'null') as Partial<Kept> | null;
    if (v === null || typeof v !== 'object') return null;
    const { source_form, recorded_by, storage, day } = v;
    if (typeof source_form !== 'string' || !Object.hasOwn(SOURCE_FORMS, source_form)) return null;
    if (typeof recorded_by !== 'string' || recorded_by.trim() === '') return null;
    if (typeof storage !== 'string' || typeof day !== 'string') return null;
    return { source_form, recorded_by, storage, day };
  } catch {
    return null;
  }
}
