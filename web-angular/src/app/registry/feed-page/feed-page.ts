import { ChangeDetectorRef, Injector, afterNextRender, viewChild } from '@angular/core';
import { DraftRegistry } from "../draft-registry";
import { writerDraft } from "../writer-draft";
import { LocalPagination } from "../../ui/local-pagination/local-pagination";
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, ChangeDetectionStrategy, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { RegistryApi } from "../api";
import { Session } from "../session";
import { SessionRequired } from "../session-required/session-required";
import { FormState } from "../form-state";
import { WriteLog } from "../after-write";
import { FeedEditor } from "../feed-editor/feed-editor";
import { FeedOverview as FeedOverviewView } from "../feed-overview/feed-overview";
import { CropSales } from "../crop-sales/crop-sales";
import { type FeedNames, type FeedRevision } from "../feed-changes";
import { FeedHistory } from "../feed-history/feed-history";
import { type FeedRecord, type FeedOverview, type FeedDay } from "../feed-model";
import { errorText } from "../check-presentation";
import { farmToday } from "../today";
import { formatMinor } from "../money";
import { purchasePrice, purchaseQuantity, sackPrice } from "../feed-purchase";
import { TextInput } from "../../ui/input";
import { Button } from "../../ui/button";
import { Card, ErrorPanel, StatusBadge, type BadgeTone } from "../../ui/surface";
import { TextLink } from "../../ui/text";
import { Cell } from "../../ui/cell";
import { ScrollRegion } from "../../ui/scroll-region";
import { NgTemplateOutlet } from '@angular/common';
import { SectionHeading } from "../../ui/heading";
import { dayStanding, deliveredWithin, feedApproxDate, feedDay, feedDelivery, feedLabel, feedProvenance, feedRange, feedRelativeDay, feedWeekday, kanals } from "../feed-format";
import { FieldLabel, HelpText } from "../../ui/text";
import { PageHeading } from "../../ui/heading";

/** What each removable record is called, by the route it is removed through. */
const REMOVABLE = { expenses: 'expense', purchases: 'purchase', sales: 'sale', sale_payments: 'payment' } as const;
type Removable = keyof typeof REMOVABLE;

@Component({
  selector: 'app-feed-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CropSales,
    FeedOverviewView,
    FeedHistory,
    LocalPagination,
    RouterLink,
    FormsModule,
    SessionRequired,
    FeedEditor,
    TextInput,
    Button,
    Card,
    ErrorPanel,
    FieldLabel,
    HelpText,
    PageHeading,
    SectionHeading,
    StatusBadge,
    TextLink,
    Cell,
    ScrollRegion,
    NgTemplateOutlet,
  ],
  templateUrl: './feed-page.html',
  styleUrl: './feed-page.css',
})
export class FeedPage {
  readonly session = inject(Session);
  private readonly api = inject(RegistryApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly log = inject(WriteLog);
  readonly items = signal<FeedRecord[]>([]);
  readonly records = signal<FeedRecord[]>([]);
  readonly detail = signal<FeedRecord | null>(null);
  readonly overview = signal<FeedOverview | null>(null);
  readonly error = signal('');
  readonly loading = signal(true);
  readonly rangeLoading = signal(false);
  /** The date boxes are open. The dates on screen are always written on the button that opens them. */
  readonly rangeOpen = signal(false);
  readonly period = signal('');
  readonly revisions = signal<FeedRevision[]>([]);
  /** Shown in the panel that failed; the page's own error sits far above an open crop row. */
  readonly historyError = signal('');
  /** Whose correction history is open: it renders beside that record, not at the foot of the page. */
  readonly historyFor = signal<string | null>(null);
  readonly state = new FormState<unknown>();
  protected readonly day = feedDay;
  protected readonly delivery = feedDelivery;
  protected readonly quantity = purchaseQuantity;
  protected readonly price = purchasePrice;
  protected readonly relDay = feedRelativeDay;
  protected readonly weekday = feedWeekday;
  protected readonly label = feedLabel;
  protected readonly provenance = feedProvenance;
  protected readonly standing = dayStanding;
  private readonly injector = inject(Injector);
  readonly today = farmToday();
  readonly dateKeys = ['sowing', 'cutting_start', 'cutting_end'];
  mode = 'overview';
  id = '';
  from = '';
  to = farmToday();
  itemFilter = '';
  cropSearch = '';
  cropStatus = '';
  itemOpen = false;
  itemEdit: FeedRecord | null = null;
  editor = false;
  editRecord: FeedRecord | null = null;
  expenseOpen = false;
  expenseEdit: FeedRecord | null = null;
  removeTarget: FeedRecord | null = null;
  /** Which route removes it. A sale and an expense both name a crop, so this is told, never guessed. */
  removeEntity: Removable = 'expenses';
  protected removeNoun(): string {
    return REMOVABLE[this.removeEntity];
  }
  private readonly primaryEditor = viewChild<FeedEditor>('primaryEditor');
  private readonly itemEditor = viewChild<FeedEditor>('itemEditor');
  private readonly expenseEditor = viewChild<FeedEditor>('expenseEditor');
  private readonly drafts = inject(DraftRegistry);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private loadGeneration = 0;
  private historyGeneration = 0;
  private rangeGeneration = 0;
  private readonly removalDraft = writerDraft({
    name: 'Feed removal',
    fields: {},
    states: [this.state],
  });
  async openEditor(slot: 'primary' | 'item' | 'expense', record: FeedRecord | null) {
    const editor =
      slot === 'item'
        ? this.itemEditor()
        : slot === 'expense'
          ? this.expenseEditor()
          : this.primaryEditor();
    const open = () => {
      if (slot === 'item') {
        this.itemEdit = record;
        this.itemOpen = true;
      } else if (slot === 'expense') {
        this.expenseEdit = record;
        this.expenseOpen = true;
      } else {
        this.editRecord = record;
        this.editor = true;
      }
    };
    if (editor) await editor.writer.transition(open);
    else open();
    this.changeDetector.markForCheck();
    this.focusEditor(slot);
  }
  /** Every form opens beside the control that asked for it; take the eye and the caret there. */
  private focusEditor(slot: string): void {
    afterNextRender(() => {
      const host = document.querySelector<HTMLElement>(`[data-editor-slot="${slot}"]`);
      host?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      host?.querySelector<HTMLElement>('input:not([type=checkbox]), select, textarea')?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      ++this.loadGeneration;
      ++this.historyGeneration;
      ++this.rangeGeneration;
    });
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe(() => {
      this.editor = false;
      this.itemOpen = false;
      this.expenseOpen = false;
      this.editRecord = null;
      this.expenseEdit = null;
      this.itemEdit = null;
      this.detail.set(null);
      this.rangeOpen.set(false);
      this.period.set('');
      this.mode = this.route.snapshot.data['feedMode'] ?? 'overview';
      this.id = this.route.snapshot.paramMap.get('id') ?? '';
      this.itemFilter = this.route.snapshot.queryParamMap.get('item') ?? '';
      this.from = this.route.snapshot.queryParamMap.get('from') ?? '';
      this.to = this.route.snapshot.queryParamMap.get('to') ?? this.today;
      void this.load();
    });
  }
  title() {
    const d = this.detail();
    if (this.id === 'new') return this.mode === 'crops' ? 'Add crop' : 'Record purchase';
    if (this.id && d) return this.mode === 'crops' ? d.label : `${this.itemName(d.item_id)}, ${feedDelivery(d)}`;
    return (
      { overview: 'Feed', daily: 'Feeding days', crops: 'Fodder crops', purchases: 'Feed purchases', items: 'Feed catalogue' } as Record<string, string>
    )[this.mode] ?? 'Feed';
  }
  /** One sentence per view saying what the list is -- not the same paragraph on all six. */
  intro() {
    return (
      {
        daily: 'One feeding account per day. A missing day means not recorded, never not fed.',
        crops: 'Your own fodder: plots, lifecycle and what each crop has cost so far.',
        purchases: 'Feed bought in, as recorded. A recorded cost is not a payment.',
        items: 'The feed items you choose from when recording feeding and purchases.',
      } as Record<string, string>
    )[this.mode] ?? '';
  }
  /** What today still needs. Dates that leave today out cannot say, so the button only opens it. */
  protected readonly todayAction = computed(() => {
    const today = this.overview()?.days.find((d) => d.on === this.today);
    if (!today) return { label: "Open today's feeding", done: true };
    if (!today.summary) return { label: "Record today's feeding", done: false };
    return today.summary.completeness === 'partial'
      ? { label: "Finish today's feeding", done: false }
      : { label: "Open today's feeding", done: true };
  });
  toggleRange() {
    const o = this.overview();
    // Dates typed but never shown are dropped, so the boxes open on what is on screen.
    if (!this.rangeOpen() && o) [this.from, this.to] = [o.from, o.to];
    this.rangeOpen.update((open) => !open);
  }
  /** Refused dates keep the boxes open, beside the reason. */
  async applyRange() {
    await this.loadRange();
    if (this.overview()) this.rangeOpen.set(false);
  }
  /** Newest first: the day you are most likely to open is today or yesterday. */
  days(o: FeedOverview): FeedDay[] {
    return [...o.days].sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0));
  }
  cropTone(r: FeedRecord): BadgeTone {
    if (r.archived || r.status === 'finished') return 'ended';
    return r.status === 'cutting' ? 'success' : 'neutral';
  }
  cropStatusLabel(r: FeedRecord): string {
    return r.archived ? 'Archived' : feedLabel(r.status);
  }
  closeHistory() {
    ++this.historyGeneration;
    this.historyFor.set(null);
    this.revisions.set([]);
  }
  words(v: string) {
    return feedLabel(v);
  }
  money(v: number | null) {
    return v === null ? 'Cost unknown' : formatMinor(v);
  }
  protected readonly named = (id: string) => this.itemName(id);
  itemName(id: string) {
    return this.items().find((i) => i.id === id)?.label ?? id;
  }
  agreement(r: FeedRecord) {
    const sack = sackPrice(r);
    if (sack !== null)
      return `${this.money(sack)} per sack of ${r.sack_kg} kg${r.pricing === 'total' ? ', from the known goods total' : ''}`;
    return r.pricing === 'rate'
      ? `${this.money(r.basis_price_minor)} per ${r.basis_quantity} ${r.basis_unit}`
      : r.pricing === 'total'
        ? 'Known goods total; no weight inferred'
        : 'Total unknown; excluded from recorded cost totals';
  }
  cropDate(d: FeedRecord, k: string) {
    const o = d as unknown as Record<string, string | null>;
    return feedApproxDate(o[k + '_on'], o[k + '_precision']);
  }
  /** No expense is not a cost of zero: nothing was entered. */
  expenseTotal(d: FeedRecord): string {
    const expenses = d.expenses ?? [];
    return expenses.length ? formatMinor(expenses.reduce((n, e) => n + (e.amount_minor ?? 0), 0)) : 'None entered';
  }
  filtered() {
    // The catalogue has no filters: items carry no date, and the date filter
    // below would drop every one of them.
    const rows = this.mode === 'items' ? [...this.records()] : this.records().filter(
      (r) =>
        this.mode === 'crops' ?
        ((!this.cropSearch || (r.label + ' ' + (r.plot ?? '')).toLowerCase().includes(this.cropSearch.toLowerCase())) && (!this.cropStatus || (this.cropStatus === 'archived' ? r.archived : r.status === this.cropStatus && !r.archived))) :
        ((!this.itemFilter || r.item_id === this.itemFilter) &&
          deliveredWithin(r, this.from, this.to)),
    );
    if (this.mode === 'purchases') return rows.sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0));
    if (this.mode === 'items') return rows.sort((a, b) => Number(a.archived) - Number(b.archived) || a.label.localeCompare(b.label));
    // Crops: the ones still feeding the herd first.
    const rank = (r: FeedRecord) => (r.archived ? 3 : r.status === 'cutting' ? 0 : r.status === 'growing' ? 1 : 2);
    return rows.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
  }
  async load() {
    ++this.rangeGeneration;
    this.rangeLoading.set(false);
    ++this.historyGeneration;
    this.revisions.set([]);
    this.historyFor.set(null);
    const generation = ++this.loadGeneration,
      mode = this.mode,
      id = this.id;
    this.loading.set(true);
    this.error.set('');
    try {
      const items = await this.api.feedGet<FeedRecord[]>('items');
      if (generation !== this.loadGeneration) return;
      this.items.set(items);
      if (mode === 'overview' || mode === 'daily') await this.loadRange();
      else {
        const [records, detail] = await Promise.all([
          mode === 'items' ? Promise.resolve(items) : this.api.feedGet<FeedRecord[]>(mode),
          id && id !== 'new'
            ? this.api.feedGet<FeedRecord>(mode + '/' + id)
            : Promise.resolve(null),
        ]);
        if (generation !== this.loadGeneration) return;
        this.records.set(records);
        this.detail.set(detail);
      }
    } catch (error) {
      if (generation === this.loadGeneration) this.error.set(errorText(error));
    } finally {
      if (generation === this.loadGeneration) this.loading.set(false);
    }
  }
  async loadRange() {
    const generation = ++this.rangeGeneration;
    this.rangeLoading.set(true);
    this.overview.set(null);
    this.error.set('');
    try {
      const q = new URLSearchParams({ to: this.to });
      if (this.from) q.set('from', this.from);
      const o = await this.api.feedGet<FeedOverview>('overview?' + q);
      if (generation !== this.rangeGeneration) return;
      this.overview.set(o);
      this.from = o.from;
      this.to = o.to;
      this.period.set(feedRange(o.from, o.to));
      this.error.set('');
    } catch (e) {
      if (generation === this.rangeGeneration) this.error.set(errorText(e));
    } finally {
      if (generation === this.rangeGeneration) this.rangeLoading.set(false);
    }
  }
  cancelEditor() {
    this.editor = false;
    if (this.id === 'new') void this.router.navigate(['/feed', this.mode]);
  }
  async saved(r: FeedRecord, slot: 'primary' | 'item' | 'expense' = 'primary') {
    if (slot === 'item') this.itemOpen = false;
    else if (slot === 'expense') this.expenseOpen = false;
    else this.editor = false;
    if (slot === 'primary' && this.id === 'new')
      await this.router.navigate(['/feed', this.mode, r.id]);
    else await this.load();
  }
  protected readonly recordName: FeedNames = (kind, id) => {
    const r = kind === 'item' ? this.items().find((x) => x.id === id) : undefined;
    return r?.label ?? `a ${kind} no longer listed`;
  };
  async showRevisions(d: FeedRecord, entity = this.mode) {
    const generation = ++this.historyGeneration;
    this.revisions.set([]);
    this.historyFor.set(d.id);
    this.error.set('');
    this.historyError.set('');
    try {
      const revisions = await this.api.feedGet<FeedRevision[]>(entity + '/' + d.id + '/revisions');
      if (generation === this.historyGeneration) this.revisions.set(revisions);
    } catch (e) {
      if (generation === this.historyGeneration) this.historyError.set(errorText(e));
    }
  }
  /** Whose record it is, in the words the page uses; shown wherever removal is confirmed. */
  protected removalName(record: FeedRecord, entity: Removable): string {
    const noun = feedLabel(REMOVABLE[entity]);
    if (entity === 'sales') return `${noun} · ${record.buyer} · ${kanals(record.kanals ?? 0)}`;
    const on = feedDelivery(record);
    if (entity === 'sale_payments') {
      const buyer = this.detail()?.sales?.find((s) => s.id === record.sale_id)?.buyer;
      return [noun, buyer, on, formatMinor(record.amount_minor ?? 0)].filter(Boolean).join(' · ');
    }
    return `${noun} · ${on}`;
  }
  async startRemoval(record: FeedRecord, entity: Removable) {
    if (this.state.locked()) return;
    if (this.drafts.hasChanges() && !(await this.drafts.request())) return;
    if (
      !(await this.drafts.confirm(
        'Remove feed record?',
        this.removalName(record, entity) + '. The audit trail remains.' +
          (entity === 'purchases' ? ' A linked purchase cannot be removed.' : '') +
          (entity === 'sales' ? ' A sale with payments cannot be removed.' : ''),
        'Remove record',
      ))
    )
      return;
    this.removeTarget = record;
    this.removeEntity = entity;
    await this.remove();
    if (this.removeTarget) this.showRemoval();
  }
  /** A removal still open was refused or needs a step; its panel is at the top, out of sight of the button. */
  private showRemoval(): void {
    this.changeDetector.markForCheck();
    afterNextRender(() => {
      const panel = document.querySelector<HTMLElement>('[data-role="feed-removal"]');
      panel?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      panel?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }
  async remove() {
    const r = this.removeTarget;
    if (!r || !this.session.ready() || this.state.submitting()) return;
    const v = await this.state.runRequest(
      () =>
        [
          this.removeEntity + '/' + r.id + '/delete',
          { revision: r.revision, ...this.session.provenance() },
        ] as const,
      (request, key) => this.api.feedWrite(request[0], request[1], key),
    );
    if (v) {
      this.log.announce('Removed feed record; audit trail retained.');
      this.removeTarget = null;
      if (this.removeEntity === 'purchases') await this.router.navigate(['/feed/purchases']);
      else await this.load();
    }
  }
}
