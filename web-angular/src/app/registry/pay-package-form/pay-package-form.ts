// The pay package form: what one stint is paid, in cash and in kind.
//
// It opens on the person page for one of three jobs, and the caller picks:
//
//   neither input  -> the first package
//   startFrom      -> a NEW agreement from a later date (a raise). It begins as
//                     a copy, because the package is one unit: a raise typed on
//                     an empty form would silently end the milk and the wheat.
//   correcting     -> the SAME agreement, typed wrong. Rewritten in place.
//
// The server stays the validation (see form-state.ts). What is checked here is
// only what cannot be sent at all: a blank figure, an amount that is not a
// number, an "other" line that does not say what it is.

import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, OnInit, afterNextRender, computed, inject,
  input, output, signal,
} from '@angular/core';

import { Button } from '../../ui/button';
import { SectionHeading, SubHeading } from '../../ui/heading';
import { TextInput } from '../../ui/input';
import { ErrorPanel, ErrorText } from '../../ui/surface';
import { HelpText } from '../../ui/text';
import { WriteLog } from '../after-write';
import { RegistryApi } from '../api';
import { FormState } from '../form-state';
import { MONTH_NAMES, WHEAT_NOTE, dayText, isWheat } from '../labour-format';
import { minorToRupees, rupeesToMinor } from '../money';
import { Session } from '../session';
import { SessionRequired } from '../session-required/session-required';
import { farmToday } from '../today';
import type { BenefitPeriod, Engagement, PayBenefit, PayTermWithBenefits } from '../types';
import { WriteLock } from '../write-lock';
import { writerDraft } from '../writer-draft';

/** What the farm calls it. Wheat and flour share one stored kind. */
type Item = 'milk' | 'wheat' | 'flour' | 'accommodation' | 'other';

interface Line {
  item: Item;
  quantity: string;
  unit: string;
  period: BenefitPeriod;
  /** 1-12 as text, blank until chosen. Only sent for a yearly line. */
  month: string;
  /** 1-12 as text, blank for none. Only sent for a daily or monthly line. */
  except: string;
  details: string;
}

const ITEMS: Record<Item, { label: string; unit: string; period: BenefitPeriod }> = {
  milk: { label: 'Milk', unit: 'L', period: 'day' },
  wheat: { label: 'Wheat', unit: 'maund', period: 'month' },
  flour: { label: 'Flour', unit: 'kg', period: 'month' },
  accommodation: { label: 'Place to live', unit: '', period: 'month' },
  other: { label: 'Other', unit: '', period: 'month' },
};

function isGrain(l: Pick<Line, 'item'>): boolean {
  return l.item === 'wheat' || l.item === 'flour';
}

/** The first of `on`'s month, or of the next one. */
function firstOfMonth(on: string, next = false): string {
  const [y, m] = on.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + (next ? 1 : 0), 1)).toISOString().slice(0, 10);
}

function toLine(b: PayBenefit): Line {
  const item: Item = isWheat(b) ? 'wheat' : b.kind;
  return {
    item,
    quantity: b.quantity === null ? '' : String(b.quantity),
    unit: b.unit ?? ITEMS[item].unit,
    period: b.period ?? ITEMS[item].period,
    month: b.month === null ? '' : String(b.month),
    except: b.except_month === null ? '' : String(b.except_month),
    details: item === 'wheat' ? '' : (b.note ?? ''),
  };
}

@Component({
  selector: 'app-pay-package-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, ErrorPanel, ErrorText, HelpText, SectionHeading, SessionRequired, SubHeading, TextInput, WriteLock],
  templateUrl: './pay-package-form.html',
  styleUrl: './pay-package-form.css',
})
export class PayPackageForm implements OnInit {
  readonly engagement = input.required<Engagement>();
  readonly correcting = input<PayTermWithBenefits | null>(null);
  readonly startFrom = input<PayTermWithBenefits | null>(null);
  /** Dates that already start a package. The server refuses a second on one date. */
  readonly takenDates = input<readonly string[]>([]);
  readonly saved = output<void>();
  readonly cancelled = output<void>();

  private readonly api = inject(RegistryApi);
  private readonly writeLog = inject(WriteLog);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly session = inject(Session);

  protected readonly items = ITEMS;
  protected readonly months = MONTH_NAMES;
  protected readonly from = signal('');
  protected readonly cash = signal('');
  /** The month with no cash, 1-12 as text, blank for none. */
  protected readonly cashExcept = signal('');
  protected readonly note = signal('');
  protected readonly lines = signal<Line[]>([]);
  protected readonly state = new FormState<unknown>();
  protected readonly draft = writerDraft({
    name: 'Pay package',
    fields: { from: this.from, cash: this.cash, cashExcept: this.cashExcept, note: this.note, lines: this.lines },
    states: [this.state],
  });

  /** Fixed by the kind of stint: a day rate on a salary would be offered as a month's pay. */
  protected readonly period = computed(
    () => this.correcting()?.cash_period ?? (this.engagement().kind === 'daily' ? 'day' : 'month'),
  );

  protected readonly heading = computed(() => {
    if (this.correcting()) return 'Correct the pay package';
    return this.startFrom() ? 'Change the pay package from a date' : 'Add a pay package';
  });

  ngOnInit(): void {
    const source = this.correcting() ?? this.startFrom();
    this.from.set(this.correcting()?.effective_from ?? this.openDate());
    if (source) {
      this.cash.set(minorToRupees(source.cash_minor));
      this.cashExcept.set(source.cash_except_month === null ? '' : String(source.cash_except_month));
      this.lines.set(source.benefits.map(toLine));
    }
    // A note belongs to the agreement it was written on, so a raise starts without it.
    this.note.set(this.correcting()?.note ?? '');
    this.draft.accept();
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLInputElement>('input[name="cash_minor"]')?.focus(),
      { injector: this.injector },
    );
  }

  /** A payroll run looks the package up on its FIRST day, so mid-month would miss that month. */
  private openDate(): string {
    let on = firstOfMonth(farmToday());
    while (this.takenDates().includes(on)) on = firstOfMonth(on, true);
    return on;
  }

  /**
   * What can still be added. The server allows one regular line of each kind and one
   * yearly one, except other. Wheat and flour are one kind to it, and milk is never yearly.
   */
  protected readonly addable = computed(() => {
    const used = new Set(this.lines().map((l) => l.item));
    const grain = this.lines().filter(isGrain).length;
    return (Object.keys(ITEMS) as Item[]).filter((i) => {
      if (i === 'other') return true;
      if (i === 'wheat' || i === 'flour') return grain < 2;
      return !used.has(i);
    });
  });

  protected add(item: Item): void {
    if (this.state.locked()) return;
    const { unit } = ITEMS[item];
    // A second grain line can only be the other sort, so it starts as that.
    const second = isGrain({ item }) && this.lines().some((l) => isGrain(l) && l.period !== 'year');
    const period = second ? 'year' : ITEMS[item].period;
    const at = this.lines().length;
    this.lines.update((all) => [...all, { item, quantity: '', unit, period, month: '', except: '', details: '' }]);
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLInputElement>(`[data-line="${at}"] input`)?.focus(),
      { injector: this.injector },
    );
  }

  protected remove(at: number): void {
    if (this.state.locked()) return;
    this.lines.update((all) => all.filter((_, i) => i !== at));
  }

  protected edit(at: number, change: Partial<Line>): void {
    if (this.state.locked()) return;
    this.lines.update((all) => all.map((l, i) => (i === at ? { ...l, ...change } : l)));
  }

  private amount(l: Line): number | null {
    const text = l.quantity.trim();
    return /^\d+(\.\d+)?$/.test(text) && Number(text) > 0 ? Number(text) : null;
  }

  /** The first thing still needed, in words, or null when the package can be sent. */
  protected readonly missing = computed<string | null>(() => {
    if (!this.from()) return 'Enter the date this package starts.';
    if (rupeesToMinor(this.cash()) === null) return `Enter the pay for each ${this.period()} in rupees. Use 0 if there is no cash pay.`;
    for (const l of this.lines()) {
      const name = ITEMS[l.item].label.toLowerCase();
      if (l.item === 'accommodation') continue;
      if (l.item === 'other') {
        if (!l.details.trim()) return 'Say what each "other" line is, or remove it.';
        if (!l.quantity.trim()) continue;
      }
      if (this.amount(l) === null) return `Enter how much ${name}, as a number above zero, or remove the line.`;
      if (!l.unit.trim()) return `Enter the unit for ${l.item === 'other' ? l.details.trim() : name}, such as kg.`;
      if (l.period === 'year' && !l.month) return `Choose the month ${l.item === 'other' ? l.details.trim() : name} is given in.`;
    }
    const grain = this.lines().filter(isGrain);
    const yearly = grain.filter((l) => l.period === 'year').length;
    if (grain.length - yearly > 1) return 'Only one wheat or flour line can be regular. Make the other once a year, or remove it.';
    if (yearly > 1) return 'Only one wheat or flour line can be once a year. Make the other every month, or remove it.';
    return null;
  });

  private benefits() {
    return this.lines().map((l) => {
      const quantity = l.item === 'accommodation' ? null : this.amount(l);
      return {
        kind: l.item === 'wheat' ? 'flour' : l.item,
        quantity,
        unit: quantity === null ? null : l.unit.trim(),
        period: quantity === null ? null : l.period,
        ...(quantity !== null && l.period === 'year' ? { month: Number(l.month) } : {}),
        ...(quantity !== null && l.period !== 'year' && l.except ? { except_month: Number(l.except) } : {}),
        note: l.item === 'wheat' ? WHEAT_NOTE : l.details.trim() || null,
      };
    });
  }

  protected async submit(ev: Event): Promise<void> {
    ev.preventDefault();
    const cash_minor = rupeesToMinor(this.cash());
    // After a lost response the frozen request is retried, whatever the form now says.
    if (!this.state.uncertain() && (this.missing() !== null || cash_minor === null)) return;
    const correcting = this.correcting();
    const result = await this.state.runRequest(
      () => ({
        effective_from: this.from(),
        cash_minor: cash_minor!,
        cash_period: this.period(),
        ...(this.period() === 'month' && this.cashExcept() ? { cash_except_month: Number(this.cashExcept()) } : {}),
        benefits: this.benefits(),
        note: this.note().trim() || null,
        recorded_by: this.session.provenance().recorded_by,
      }),
      (body, key) =>
        correcting ? this.api.correctTerm(correcting.id, body, key) : this.api.setTerm(this.engagement().id, body, key),
    );
    if (result) {
      this.writeLog.announce(`Pay package from ${dayText(this.from())} saved`);
      this.draft.accept();
      this.saved.emit();
    }
  }

  protected async cancel(): Promise<void> {
    await this.draft.transition(() => this.cancelled.emit());
  }
}
