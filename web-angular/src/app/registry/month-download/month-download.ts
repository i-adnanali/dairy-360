import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import type { WorkbookCheck } from '@dairy/shared';
import { Button } from '../../ui/button';
import { RegistryApi } from '../api';

type Range = WorkbookCheck['range'];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (month: string) => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
function monthAfter(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/**
 * Download a month as an Excel file.
 *
 * What is still open never blocks the download: only the owner knows whether a
 * gap is a mistake. The file is asked for with the month and range of the check
 * ON SCREEN, so what was read and what is saved cannot differ.
 */
@Component({
  selector: 'app-month-download',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button],
  templateUrl: './month-download.html',
  styleUrl: './month-download.css',
})
export class MonthDownload {
  /** `month` is YYYY-MM, or null for the server's choice: the last finished month. */
  static open(dialog: Dialog, month: string | null) {
    return dialog.open<void, { month: string | null }, MonthDownload>(MonthDownload, {
      data: { month },
      ariaModal: true,
      ariaLabelledBy: 'month-download-title',
      autoFocus: '[data-role="download"]',
      restoreFocus: true,
      width: 'min(32rem, calc(100vw - 2rem))',
    });
  }

  private readonly api = inject(RegistryApi);
  protected readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');

  private readonly month = signal(inject<{ month: string | null }>(DIALOG_DATA).month);
  protected readonly range = signal<Range>('month');
  /** The answer for what is chosen now. Null while it is being asked for, or when that failed. */
  protected readonly check = signal<WorkbookCheck | null>(null);
  /** The last answer of any kind: it knows the stepper's two ends and what "Everything" covers. */
  protected readonly known = signal<WorkbookCheck | null>(null);
  protected readonly making = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly title = computed(() => {
    const month = this.month(), known = this.known();
    if (this.range() === 'all' && known) return known.allLabel;
    if (!month) return 'Last finished month';
    return monthName(month) + (month === known?.currentMonth ? ', so far' : '');
  });
  protected readonly atFirst = computed(() => this.stuck() || this.month()! <= this.known()!.firstMonth);
  protected readonly atLast = computed(() => this.stuck() || this.month()! >= this.known()!.currentMonth);
  private readonly stuck = computed(() => this.making() || this.range() === 'all' || !this.month() || !this.known());

  /** Every question raises this; an answer to an older one is dropped. */
  private asked = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.asked++);
    void this.ask();
  }

  protected step(by: number) {
    if (by < 0 ? this.atFirst() : this.atLast()) return;
    this.month.set(monthAfter(this.month()!, by));
    void this.ask();
  }
  protected choose(range: Range) {
    if (this.making() || range === this.range()) return;
    this.range.set(range);
    void this.ask();
  }
  /** Asks again for whatever failed. The button it came from is about to go, so focus moves first. */
  protected retry() {
    this.main().nativeElement.focus();
    void (this.check() ? this.download() : this.ask());
  }

  private async ask() {
    const turn = ++this.asked, month = this.month();
    this.check.set(null);
    this.error.set(null);
    try {
      const answer = await this.api.workbookCheck({ range: this.range(), ...(month ? { month } : {}) });
      if (turn !== this.asked) return;
      this.month.set(answer.month);
      this.known.set(answer);
      this.check.set(answer);
    } catch (e) {
      if (turn === this.asked) this.error.set((e as Error).message);
    }
  }

  protected async download() {
    const check = this.check();
    if (!check || this.making()) return;
    const turn = ++this.asked;
    this.error.set(null);
    this.making.set(true);
    try {
      const file = await this.api.workbookFile({ range: check.range, month: check.month });
      if (turn !== this.asked) return;
      save(file, check.filename);
      this.ref.close();
    } catch (e) {
      if (turn === this.asked) this.error.set((e as Error).message);
    } finally {
      this.making.set(false);
    }
  }
}

function save(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
