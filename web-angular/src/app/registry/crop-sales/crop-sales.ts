import {
  ChangeDetectionStrategy, Component, Injector, TemplateRef, afterNextRender, computed, inject, input, output,
  signal, viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FeedEditor } from '../feed-editor/feed-editor';
import { feedApproxDate, feedDay, feedLabel, kanals } from '../feed-format';
import type { FeedRecord, SaleView } from '../feed-model';
import { formatMinor } from '../money';
import { LocalPagination } from '../../ui/local-pagination/local-pagination';
import { Button } from '../../ui/button';
import { Cell } from '../../ui/cell';
import { ScrollRegion } from '../../ui/scroll-region';
import { SectionHeading } from '../../ui/heading';
import { HelpText } from '../../ui/text';

/** A record the page should show the history of, or remove, and the route it lives under. */
export interface SaleRecordAction {
  record: FeedRecord;
  entity: 'sales' | 'sale_payments';
}
type OpenForm =
  | { entity: 'sales'; record: SaleView | null }
  | { entity: 'sale_payments'; saleId: string; record: FeedRecord | null };

/**
 * A crop's season-long sales by the kanal, and what each buyer has paid.
 *
 * Every figure comes from the server; nothing is added up here. History and
 * removal belong to the page, which already owns both panels.
 */
@Component({
  selector: 'app-crop-sales',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Cell, FeedEditor, HelpText, LocalPagination, NgTemplateOutlet, ScrollRegion, SectionHeading],
  templateUrl: './crop-sales.html',
  // The page's own table rules, so the two tables on it cannot drift apart.
  styleUrl: '../feed-page/feed-page.css',
})
export class CropSales {
  readonly crop = input.required<FeedRecord>();
  /** The page's correction-history panel, rendered here beside the record it is about. */
  readonly history = input.required<TemplateRef<unknown>>();
  readonly historyFor = input<string | null>(null);
  readonly changed = output<void>();
  readonly showHistory = output<SaleRecordAction>();
  readonly closeHistory = output<void>();
  readonly removeRecord = output<SaleRecordAction>();

  readonly editor = viewChild(FeedEditor);
  private readonly injector = inject(Injector);
  protected readonly sales = computed(() => this.crop().sales ?? []);
  protected readonly summary = computed(() => this.crop().sales_summary ?? null);
  /** The buyer whose payments are listed. */
  protected readonly opened = signal<string | null>(null);
  private readonly requested = signal<OpenForm | null>(null);
  /** The open form, unless the record it is about has gone. */
  protected readonly form = computed(() => {
    const form = this.requested();
    if (!form) return null;
    if (form.entity === 'sales') {
      return !form.record || this.sales().some((s) => s.id === form.record!.id) ? form : null;
    }
    const sale = this.sales().find((s) => s.id === form.saleId);
    if (!sale) return null;
    return !form.record || sale.payments.some((p) => p.id === form.record!.id) ? form : null;
  });
  protected readonly payer = computed(() => {
    const form = this.form();
    return form?.entity === 'sale_payments' ? this.sales().find((s) => s.id === form.saleId) : undefined;
  });

  protected readonly money = formatMinor;
  protected readonly day = feedDay;
  protected readonly approx = feedApproxDate;
  protected readonly label = feedLabel;
  protected readonly kanals = kanals;

  protected balance(s: SaleView): string {
    if (s.balance_minor === null) return '—';
    if (s.balance_minor === 0) return 'Settled';
    return s.balance_minor > 0
      ? `Owes ${formatMinor(s.balance_minor)}`
      : `In credit ${formatMinor(-s.balance_minor)}`;
  }

  protected async open(form: OpenForm): Promise<void> {
    const show = () => this.requested.set(form);
    const editor = this.form() ? this.editor() : undefined;
    if (editor) await editor.writer.transition(show);
    else show();
    afterNextRender(() => {
      const host = document.querySelector<HTMLElement>('[data-editor-slot="sales"]');
      host?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      host?.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }
  protected close(): void {
    this.requested.set(null);
  }
  protected saved(): void {
    this.close();
    this.changed.emit();
  }
  protected toggleHistory(record: FeedRecord, entity: SaleRecordAction['entity']): void {
    if (this.historyFor() === record.id) this.closeHistory.emit();
    else this.showHistory.emit({ record, entity });
  }
}
