import { normalizeFeed, type FeedWireRecord } from "../feed-model";
import { ChangeDetectorRef, DestroyRef } from '@angular/core';
import { Field } from "../../ui/field/field";
import { ElementRef, untracked } from '@angular/core';
import { writerDraft } from "../writer-draft";
import { WriteLock } from "../write-lock";
import { PrecisionDateControl, DateEntry, PrecisionDate } from "../precision-date/precision-date";
import { Component, ChangeDetectionStrategy, inject, input, output, effect } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiError, RegistryApi } from "../api";
import { Session } from "../session";
import { SessionRequired } from "../session-required/session-required";
import { FormState } from "../form-state";
import { WriteLog } from "../after-write";
import { TextInput } from "../../ui/input";
import { errorText } from "../check-presentation";
import { FeedChangeList } from "../feed-change-list/feed-change-list";
import { feedChanges, type FeedChange } from "../feed-changes";
import { SOURCE_FORMS, feedLabel, feedProvenance } from "../feed-format";
import { Button } from "../../ui/button";
import { Card, ErrorPanel } from "../../ui/surface";
import { FieldLabel, HelpText } from "../../ui/text";
import { blankFeed, categories, type FeedRecord } from "../feed-model";
import { parseDateEntry } from "../date-parse";
import { formatMinor, rupeesToMinor } from "../money";

@Component({
  selector: 'app-feed-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Field,
    FeedChangeList,
    WriteLock,
    PrecisionDateControl,
    FormsModule,
    SessionRequired,
    TextInput,
    Button,
    Card,
    ErrorPanel,
    FieldLabel,
    HelpText,
  ],
  templateUrl: './feed-editor.html',
  styleUrl: './feed-editor.css',
})
export class FeedEditor {
  readonly entity = input.required<string>();
  readonly record = input<FeedWireRecord | null>(null);
  readonly items = input<FeedRecord[]>([]);
  readonly cropId = input('');
  readonly saleId = input('');
  /** Off where the page heading already names the form ("Add crop" on /feed/crops/new). */
  readonly titled = input(true);
  protected readonly label = feedLabel;
  protected provenance(r: FeedWireRecord | null): string {
    return r ? feedProvenance(r) : '';
  }
  readonly saved = output<FeedRecord>();
  readonly cancelled = output<void>();
  readonly addItem = output<void>();
  readonly session = inject(Session);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly origin = document.activeElement as HTMLElement | null;
  private readonly api = inject(RegistryApi);
  private readonly log = inject(WriteLog);
  readonly state = new FormState<FeedRecord>();
  readonly categories = categories;
  readonly expenseCategories = [
    'seed',
    'fertilizer',
    'irrigation',
    'machinery_cutting',
    'separate_labour',
    'other',
  ];
  /**
   * The approximate dates this form carries, as `<key>_on` and `<key>_precision`;
   * a purchase's own date is plain `on` and `on_precision`.
   */
  get dateKeys(): string[] {
    return (
      ({ crops: ['sowing', 'cutting_start', 'cutting_end'], sales: ['agreed'], purchases: ['on'] } as Record<string, string[]>)[
        this.entity()
      ] ?? []
    );
  }
  draft = blankFeed();
  dates: Record<string, string> = {};
  guesses: Record<string, boolean> = {};
  rate: number | null = null;
  goods: number | null = null;
  amount: number | null = null;
  kanalRate: number | null = null;
  transport = 0;
  other = 0;
  localError = '';
  latest: FeedWireRecord | null = null;
  originalRecord: FeedWireRecord | null = null;
  /** Paisa in the record, rupees in the boxes. */
  private loadMoney(): void {
    const rupees = (minor: number | null) => (minor === null ? null : minor / 100);
    this.rate = rupees(this.draft.basis_price_minor);
    this.goods = rupees(this.draft.goods_minor);
    this.amount = rupees(this.draft.amount_minor);
    this.kanalRate = rupees(this.draft.rate_minor);
    this.transport = this.draft.transport_minor / 100;
    this.other = this.draft.other_minor / 100;
  }
  /** What somebody else saved while this correction was open. */
  protected latestChanges(): FeedChange[] {
    return feedChanges(this.originalRecord, this.latest, (kind, id) =>
      this.items().find((i) => kind === 'item' && i.id === id)?.label ?? `a ${kind} no longer listed`);
  }
  private readonly conflictCdr = inject(ChangeDetectorRef);
  private compareGeneration = 0;
  async compareLatest() {
    const generation = ++this.compareGeneration;
    this.latest = null;
    this.localError = '';
    if (!this.record()) return;
    const entity = this.entity(),
      id = this.record()!.id;
    try {
      const latest = await this.api.feedGet<FeedWireRecord>(entity + '/' + id);
      if (generation === this.compareGeneration && this.entity() === entity && this.record()?.id === id) this.latest = latest;
    } catch (error) {
      if (generation === this.compareGeneration && this.entity() === entity && this.record()?.id === id) this.localError = errorText(error);
    } finally {
      this.conflictCdr.markForCheck();
    }
  }
  async adoptLatest() {
    const latest = this.latest;
    if (!latest) return;
    const generation = this.compareGeneration;
    await this.writer.transition(() => {
      if (generation !== this.compareGeneration || this.latest !== latest) return;
      this.originalRecord = structuredClone(latest);
      this.draft = normalizeFeed(latest);
      this.loadMoney();
      this.dateEntries = {};
      this.dateGeneration++;
      this.latest = null;
      this.state.reset();
    });
  }

  readonly writer = writerDraft({
    name: 'Feed editor',
    states: [this.state],
    snapshot: () => ({
      draft: this.draft,
      incompleteDates: Object.fromEntries(
        Object.entries(this.dateEntries ?? {}).filter(([, e]) => e.status === 'incomplete'),
      ),
      rate: this.rate,
      goods: this.goods,
      amount: this.amount,
      kanalRate: this.kanalRate,
      transport: this.transport,
      other: this.other,
    }),
    restore: (value) => {
      Object.assign(this, value);
      this.dateEntries = {};
      this.dateGeneration++;
    },
  });
  dateGeneration = 0;
  dateEntries: Record<string, DateEntry> = {};
  ngDoCheck() {
    this.writer.check();
  }
  async cancel() {
    if (await this.writer.transition(() => this.cancelled.emit()))
      setTimeout(() => this.origin?.focus());
  }
  private dateFields(k: string): [string, string] {
    return [k === 'on' ? 'on' : k + '_on', k + '_precision'];
  }
  /** What a finished or emptied date box says in the record. An exact delivery day carries no precision. */
  private dateAnswer(k: string, entry: DateEntry): Record<string, string | null> {
    const [on, precision] = this.dateFields(k);
    const value = entry.status === 'complete' ? entry.value : null;
    return k === 'on'
      ? { [on]: value?.occurred_on ?? '', [precision]: value?.date_precision === 'month' ? 'month' : null }
      : { [on]: value?.occurred_on ?? null, [precision]: value?.date_precision ?? null };
  }
  dateValue(k: string): PrecisionDate | null {
    const draft = this.draft as any;
    const [on, precision] = this.dateFields(k);
    return draft[on]
      ? {
          occurred_on: draft[on],
          date_precision: draft[precision] ?? 'day',
          occurred_time: null,
        }
      : null;
  }
  dateChanged(k: string, entry: DateEntry) {
    this.dateEntries[k] = entry;
    this.dates[k] =
      entry.status === 'complete'
        ? entry.value.occurred_on
        : entry.status === 'incomplete'
          ? '?'
          : '';
    this.guesses[k] = entry.status === 'complete' && entry.value.date_precision === 'estimated';
    if (entry.status !== 'incomplete') Object.assign(this.draft, this.dateAnswer(k, entry));
  }
  constructor() {
    inject(DestroyRef).onDestroy(() => ++this.compareGeneration);
    effect(() => {
      this.entity();
      ++this.compareGeneration;
      this.latest = null;
      this.localError = '';
      this.dateEntries = {};
      this.originalRecord = this.record() ? structuredClone(this.record()!) : null;
      this.draft = {
        ...blankFeed(),
        ...structuredClone(this.record() ?? {}),
        crop_id: this.cropId() || (this.record() ? normalizeFeed(this.record()!).crop_id : '') || '',
        sale_id: this.saleId() || (this.record() ? normalizeFeed(this.record()!).sale_id : '') || '',
      };
      this.loadMoney();
      this.dateGeneration++;
      for (const k of this.dateKeys) {
        const d = this.draft as unknown as Record<string, unknown>;
        const [onField, precisionField] = this.dateFields(k);
        const on = String(d[onField] ?? ''),
          p = d[precisionField];
        this.dates[k] =
          p === 'month' ? on.slice(0, 7) : p === 'year' || p === 'estimated' ? on.slice(0, 4) : on;
        this.guesses[k] = p === 'estimated';
      }
      untracked(() => {
        // A refusal belongs to the form it was about. Does nothing while a save is unsettled.
        this.state.reset();
        this.writer.accept();
      });
      setTimeout(() =>
        this.host.nativeElement.querySelector<HTMLInputElement>('input, select')?.focus(),
      );
    });
  }
  words(v: string) {
    return feedLabel(v);
  }
  noun() {
    return (
      (
        {
          items: 'feed item',
          crops: 'crop',
          expenses: 'expense',
          purchases: 'purchase',
          sales: 'sale',
          sale_payments: 'payment',
        } as Record<string, string>
      )[this.entity()] ?? 'record'
    );
  }
  reading(k: string) {
    const e = parseDateEntry(this.dates[k] ?? '', { estimated: this.guesses[k] ?? false });
    return e.status === 'complete'
      ? e.reading
      : e.status === 'incomplete'
        ? e.message
        : 'Date unknown';
  }
  /** The rupee boxes this form shows now: what each fills, its label, and what is in it. */
  private moneyBoxes(): Record<string, [string, number | null]> {
    switch (this.entity()) {
      case 'expenses':
      case 'sale_payments':
        return { amount_minor: ['The amount', this.amount] };
      case 'sales':
        return { rate_minor: ['The rate per kanal', this.kanalRate] };
      case 'purchases':
        return {
          ...(this.draft.pricing === 'rate' ? { basis_price_minor: ['The price', this.rate] } : {}),
          ...(this.draft.pricing === 'total' ? { goods_minor: ['The goods total', this.goods] } : {}),
          transport_minor: ['Transport', this.transport],
          other_minor: ['Other charges', this.other],
        };
      default:
        return {};
    }
  }
  protected sourceForm(form: string | null): string {
    return SOURCE_FORMS[form ?? ''] ?? feedLabel(form);
  }
  async save() {
    if (
      !this.session.ready() ||
      this.state.submitting() ||
      (this.record() && !this.writer.meaningful() && !this.state.uncertain())
    )
      return;
    this.localError = '';
    const boxes = this.moneyBoxes();
    for (const [field, [name, value]] of Object.entries(boxes)) {
      if (value === null || rupeesToMinor(String(value)) !== null) continue;
      // Set as a refusal, so the write lock takes the reader to the box itself.
      this.state.error.set(new ApiError(
        { error: 'invalid_amount', field, message: `${name} must be zero or more, with at most two decimals.` }, true));
      return;
    }
    // A box that is not on screen says nothing: what was typed in it before stays behind.
    const paisa = (field: string) => {
      const value = boxes[field]?.[1] ?? null;
      return value === null ? null : Math.round(value * 100);
    };
    const body = {
      ...this.draft,
      ...this.session.provenance(),
      basis_price_minor: paisa('basis_price_minor'),
      goods_minor: paisa('goods_minor'),
      amount_minor: paisa('amount_minor'),
      rate_minor: paisa('rate_minor'),
      transport_minor: paisa('transport_minor') ?? 0,
      other_minor: paisa('other_minor') ?? 0,
    };
    for (const k of this.dateKeys) {
      const e = this.dateEntries[k];
      // An untouched control retains the stored date and its exact precision.
      if (!e) continue;
      if (e.status === 'incomplete') {
        // A purchase cannot go without its date, so the reader is taken to the box.
        if (k === 'on')
          this.state.error.set(new ApiError({ error: 'incomplete_date', field: 'on', message: 'Finish the delivery date.' }, true));
        else this.localError = `Finish or clear the ${this.words(k)} date.`;
        return;
      }
      Object.assign(body, this.dateAnswer(k, e));
    }
    const r = await this.state.runRequest(
      () => [this.entity() + (this.draft.id ? '/' + this.draft.id : ''), body] as const,
      (request, key) => this.api.feedWrite<FeedRecord>(request[0], request[1], key),
    );
    if (r) {
      this.log.announce(`Saved ${this.noun()}${r.label ? ' ' + r.label : ''}.`);
      this.writer.accept();
      this.saved.emit(r);
    }
  }
}
