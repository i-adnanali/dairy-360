import { DraftRegistry } from "../draft-registry";
import { writerDraft } from "../writer-draft";
import { WriteLock } from "../write-lock";
import {
  Component,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  DestroyRef,
  inject,
  signal,
  ElementRef,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { ApiError, RegistryApi } from "../api";
import { Session } from "../session";
import { SessionRequired } from "../session-required/session-required";
import { FormState } from "../form-state";
import { WriteLog } from "../after-write";
import { TextInput } from "../../ui/input";
import { Button } from "../../ui/button";
import { Card, ErrorPanel, StatusBadge } from "../../ui/surface";
import { TextLink } from "../../ui/text";
import { SectionHeading } from "../../ui/heading";
import { dayStanding, feedDay, feedDelivery, feedLabel, feedProvenance, feedRelativeDay, feedWeekday } from "../feed-format";
import { FieldLabel, HelpText } from "../../ui/text";
import { PageHeading } from "../../ui/heading";
import { FeedEditor } from "../feed-editor/feed-editor";
import { blankFeed, type FeedRecord, type FeedLine } from "../feed-model";
import { farmToday } from "../today";
import { errorText } from "../check-presentation";
import { dayProblem } from "../feed-day-check";
import { copyDay, copyableDays, type DayCopy } from "../feed-day-copy";
import { RECIPIENTS, recipientLabel } from "../feed-recipients";
import { setAsideLabel, sourceChoices, type SourceChoices } from "../feed-sources";
import { feedChanges, type FeedChange, type FeedNames, type FeedRevision } from "../feed-changes";
import { FeedChangeList } from "../feed-change-list/feed-change-list";
import { FeedHistory } from "../feed-history/feed-history";

@Component({
  selector: 'app-feed-daily',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    WriteLock,
    FeedChangeList,
    FeedHistory,
    FormsModule,
    RouterLink,
    SessionRequired,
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
    FeedEditor,
  ],
  templateUrl: './feed-daily.html',
  styleUrl: './feed-daily.css',
})
export class FeedDailyScreen {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly api = inject(RegistryApi);
  readonly session = inject(Session);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly log = inject(WriteLog);
  readonly items = signal<FeedRecord[]>([]);
  readonly crops = signal<FeedRecord[]>([]);
  readonly purchases = signal<FeedRecord[]>([]);
  readonly loaded = signal(false);
  readonly loadError = signal('');
  readonly latest = signal<FeedRecord | null>(null);
  readonly purchaseSaved = signal('');
  readonly suggestions = signal<{
    herd: { id: string; name: string | null }[];
    milking: { id: string; name: string | null }[];
  }>({ herd: [], milking: [] });
  readonly state = new FormState<FeedRecord>();
  draft = blankFeed();
  review = false;
  nested = '';
  nestedItem = false;
  removing = false;
  localError = '';
  originalId = '';
  readonly assessments = ['enough', 'short', 'surplus', 'unknown', 'not_applicable'];
  private readonly draftRegistry = inject(DraftRegistry);
  originalRecord: FeedRecord | null = null;
  savedView = false;
  /** Correction history opens under the record's own actions, and closes again. */
  historyOpen = false;
  protected readonly day = feedDay;
  protected readonly delivery = feedDelivery;
  protected readonly label = feedLabel;
  protected heading(): string {
    const on = this.draft.on;
    const rel = feedRelativeDay(on);
    return rel === feedDay(on) ? `Feeding, ${feedWeekday(on)} ${feedDay(on)}` : `Feeding, ${rel.toLowerCase()} · ${feedDay(on)}`;
  }
  protected standing() {
    return dayStanding(this.originalRecord);
  }
  /** Lower-case "recorded by" on purpose: it continues "Saved account, ". */
  protected savedLine(): string {
    const r = this.originalRecord;
    if (!r) return '';
    const rest = feedProvenance({ ...r, recorded_by: null });
    return `Saved account, recorded by ${r.recorded_by} · ${rest}`;
  }
  protected toggleHistory(): void {
    this.historyOpen = !this.historyOpen;
    if (this.historyOpen) void this.showRevisions();
    else { ++this.revisionsGeneration; this.revisions.set([]); }
  }
  readonly writer = writerDraft({
    name: 'Daily feeding',
    description: () => 'Daily feeding · ' + feedDay(this.draft.on),
    states: [this.state],
    snapshot: () => this.draft,
    restore: (value) => {
      this.draft = structuredClone(value);
    },
  });
  private loadGeneration = 0;
  private latestGeneration = 0;
  private revisionsGeneration = 0;
  ngDoCheck() {
    this.writer.check();
  }
  beginEdit() {
    // A refusal over who was in a group needs the group as the records have it now.
    void this.refreshSuggestions();
    this.savedView = false;
    this.review = false;
    setTimeout(() => this.host.nativeElement.querySelector('form select, form input')?.focus());
  }
  readonly today = farmToday();
  /**
   * The Day box is being typed in. The browser reports a change at every digit
   * ("1" of "17" is already 1 September), so a typed date waits for Enter or for
   * the box to be left. A day picked from the calendar goes at once.
   */
  protected typingDay = false;
  /** Why the day asked for was not opened. */
  protected readonly dayNote = signal('');
  protected dayKey(e: KeyboardEvent): void {
    if (e.key === 'Enter') this.leaveDay();
    else if (e.key !== 'Tab') this.typingDay = true;
  }
  /** Not inline: a handler that evaluates to false cancels the click, and the box never took the caret. */
  protected dayPointer(): void {
    this.typingDay = false;
  }
  protected dayChanged(): void {
    if (!this.typingDay) void this.openDay();
  }
  protected leaveDay(): void {
    if (!this.typingDay) return;
    this.typingDay = false;
    void this.openDay();
  }
  /** Go to the day in the box; whenever the page stays, the box shows the day it stays on. */
  private async openDay(): Promise<void> {
    const input = this.host.nativeElement.querySelector('input[name="on"]') as HTMLInputElement;
    const on = input.value;
    const tooSoon = on > farmToday();
    this.dayNote.set(tooSoon ? `${feedDay(on)} has not come yet, so its feeding cannot be recorded.` : '');
    if (on === this.draft.on) return;
    if (!on || tooSoon || (await this.router.navigate(['/feed/daily', on])) === false) input.value = this.draft.on;
  }
  constructor() {
    inject(DestroyRef).onDestroy(() => { ++this.loadGeneration; ++this.latestGeneration; ++this.revisionsGeneration; });
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe(() => void this.load());
  }
  async load() {
    const generation = ++this.loadGeneration;
    ++this.latestGeneration; ++this.revisionsGeneration;
    this.latest.set(null); this.revisions.set([]); this.historyOpen = false;
    this.copied = ''; this.copyNote.set('');
    // It was asked about the day that is leaving the page, never the one arriving.
    this.removing = false;
    this.localError = '';
    this.loaded.set(false);
    try {
      const on = this.route.snapshot.paramMap.get('on') ?? farmToday();
      const [r] = await Promise.all([
        this.api.feedGet<FeedRecord | null>('daily/on/' + on),
        this.catalogues(),
      ]);
      if (generation !== this.loadGeneration) return;
      this.originalRecord = r ? structuredClone(r) : null;
      this.savedView = !!r;
      this.draft = { ...blankFeed(), ...structuredClone(r ?? {}), on: r?.on ?? on };
      this.originalId = r?.id ?? '';
      this.review = !!r;
      this.writer.accept();
      // A shortcut, so a day opens without it if the list cannot be read.
      const others = r ? [] : await this.api.feedGet<FeedRecord[]>('daily').catch(() => []);
      await this.refreshSuggestions();
      if (generation !== this.loadGeneration) return;
      this.otherDays.set(copyableDays(others ?? [], on));
      this.copyFrom = this.otherDays()[0]?.on ?? '';
      this.loadError.set('');
      this.loaded.set(true);
    } catch (e) {
      if (generation !== this.loadGeneration) return;
      this.loadError.set(errorText(e));
    }
  }
  /** Recorded days this one can be started from. */
  readonly otherDays = signal<FeedRecord[]>([]);
  protected copyFrom = '';
  protected readonly copyNote = signal('');
  /** The draft as it was copied: until it is touched, another day can still be chosen. */
  private copied = '';
  /** Copied lines start folded, so the whole day can be read at once. */
  protected readonly folded = new WeakSet<FeedLine>();
  /** Never over something typed: a copy replaces the whole draft. */
  protected copyOffered(): boolean {
    return !this.draft.id && !this.review && !this.state.locked() && this.otherDays().length > 0
      && (!this.writer.meaningful() || JSON.stringify(this.draft) === this.copied);
  }
  protected copyLabel(d: FeedRecord): string {
    const items = [...new Set(d.lines.map((l) => this.itemName(l.item_id)))].join(', ');
    return `${feedWeekday(d.on)} ${feedDay(d.on)} · ${items}`;
  }
  protected copyChosenDay(): void {
    const from = this.otherDays().find((d) => d.on === this.copyFrom);
    if (!from) return;
    this.clearRefusal();
    this.localError = '';
    const { draft, dropped, regrouped } = copyDay(from, {
      on: this.draft.on,
      crops: this.suggestedCrops().map((c) => c.id),
      purchases: this.purchases(),
      herd: this.suggestions().herd.map((a) => a.id),
      milking: this.suggestions().milking.map((a) => a.id),
    });
    Object.assign(this.draft, draft);
    for (const l of draft.lines) this.folded.add(l);
    this.copied = JSON.stringify(this.draft);
    const todo = [
      draft.assessment ? '' : 'say whether there was enough fodder',
      draft.lines.some((l) => l.quantity !== null) ? 'check the quantities' : '',
    ].filter(Boolean);
    const again = [...new Set(dropped.map((i) => this.itemName(draft.lines[i].item_id)))].join(', ');
    this.copyNote.set(
      `Copied from ${feedDay(from.on)}: ${draft.lines.length} feed ${draft.lines.length === 1 ? 'line' : 'lines'}. Nothing is saved yet. ` +
      `Now ${[todo.join(', '), 'change anything that was different'].filter(Boolean).join(' and ')}.` + (again ? ` Choose the source again for ${again}: the one on that day does not fit this date.` : '') +
      this.regroupedNote(draft.lines, regrouped),
    );
    setTimeout(() =>
      this.host.nativeElement.querySelector(`select[name="${draft.assessment ? 'fresh_status' : 'assessment'}"]`)?.focus());
  }
  /** One sentence for each different change, naming the feeds it is true of. */
  private regroupedNote(lines: readonly FeedLine[], regrouped: DayCopy['regrouped']): string {
    const feeds = new Map<string, string[]>();
    for (const r of regrouped) {
      const names = (ids: string[], verb: string) => (ids.length ? `${ids.map((id) => this.animalName(id)).join(', ')} ${verb}` : '');
      const change = [names(r.joined, 'joined'), names(r.left, 'left')].filter(Boolean).join(', ');
      feeds.set(change, [...new Set([...(feeds.get(change) ?? []), this.itemName(lines[r.index].item_id)])]);
    }
    return [...feeds].map(([change, items]) => ` Who was fed is different on this day for ${items.join(' and ')}: ${change}.`).join('');
  }
  async catalogues() {
    const generation = this.loadGeneration;
    const [i, c, p] = await Promise.all([
      this.api.feedGet<FeedRecord[]>('items'),
      this.api.feedGet<FeedRecord[]>('crops'),
      this.api.feedGet<FeedRecord[]>('purchases'),
    ]);
    if (generation !== this.loadGeneration) return;
    this.items.set(i);
    this.crops.set(c);
    this.purchases.set(p);
  }
  async refreshSuggestions() {
    const on = this.draft.on;
    const generation = this.loadGeneration;
    try {
      const suggestions = await this.api.feedGet<any>('recipients?on=' + on);
      if (generation !== this.loadGeneration || on !== this.draft.on) return;
      this.suggestions.set(suggestions);
    } catch (e) {
      if (generation === this.loadGeneration && on === this.draft.on) this.localError = errorText(e);
    } finally {
      this.changeDetector.markForCheck();
    }
  }
  /** Lines whose less likely sources were asked for. */
  protected readonly allSources = new WeakSet<FeedLine>();
  protected readonly setAside = setAsideLabel;
  protected choices(l: FeedLine, all = this.allSources.has(l)): SourceChoices {
    return sourceChoices(l, { on: this.draft.on, items: this.items(), crops: this.suggestedCrops(),
      purchases: this.purchases(), savedPurchase: this.purchaseSaved() }, all);
  }
  protected toggleAllSources(l: FeedLine): void {
    if (!this.allSources.delete(l)) this.allSources.add(l);
  }
  protected itemChanged(l: FeedLine): void {
    l.sources = [];
    this.allSources.delete(l);
  }
  suggestedCrops() {
    return this.crops().filter(
      (c) =>
        this.draft.on < farmToday() ||
        (!c.archived && c.status !== 'finished') ||
        this.draft.lines.some((l) => l.sources.some((s) => s.ref_id === c.id)),
    );
  }
  words(v: string) {
    return feedLabel(v);
  }
  itemName(id: string) {
    return this.items().find((x) => x.id === id)?.label ?? id;
  }
  freshChanged() {
    if (this.draft.fresh_status === 'none') this.draft.assessment = 'not_applicable';
    else if (this.draft.fresh_status === 'unknown') this.draft.assessment = 'unknown';
    else this.draft.assessment = '';
  }
  /** A refusal is about what was there; it goes once that changes. A conflict still needs its answer. */
  protected clearRefusal(): void {
    const e = this.state.error();
    if (e?.isRefusal && e.code !== 'feed_conflict') this.state.error.set(null);
  }
  protected removeLine(i: number): void {
    this.clearRefusal();
    this.draft.lines.splice(i, 1);
  }
  addLine() {
    this.clearRefusal();
    this.draft.lines.push({
      item_id: '',
      quantity: null,
      unit: null,
      preparation: 'unknown',
      recipients: '',
      animal_ids: [],
      recipients_confirmed: false,
      sources: [],
      purpose: null,
      notes: null,
    });
  }
  hasSource(l: FeedLine, k: string, id: string | null) {
    return l.sources.some((s) => s.kind === k && s.ref_id === id);
  }
  toggleSource(l: FeedLine, k: string, id: string | null) {
    if (this.hasSource(l, k, id)) {
      l.sources = l.sources.filter((s) => !(s.kind === k && s.ref_id === id));
      // Listed only because it was chosen: it must not vanish under the pointer.
      const rest = this.choices(l, false);
      if ([...rest.moreCrops, ...rest.morePurchases].some((r) => r.id === id)) this.allSources.add(l);
    } else l.sources.push({ kind: k, ref_id: id });
  }
  protected readonly recipients = RECIPIENTS;
  protected readonly recipientLabel = recipientLabel;
  /** Who is in a group on this day; null for an answer that is not a group. */
  protected groupOn(recipients: string): string[] | null {
    const s = this.suggestions();
    return recipients === 'herd' ? s.herd.map((a) => a.id) : recipients === 'milking' ? s.milking.map((a) => a.id) : null;
  }
  protected giveTo(l: FeedLine, recipients: string): void {
    this.clearRefusal();
    l.recipients = recipients;
    this.refreshLine(l);
  }
  refreshLine(l: FeedLine) {
    l.animal_ids = this.groupOn(l.recipients) ?? [];
  }
  /** A saved day keeps its animals; this says the herd records now give others. */
  protected groupDiffers(l: FeedLine): boolean {
    const now = this.groupOn(l.recipients);
    return !!now && (now.length !== l.animal_ids.length || now.some((id) => !l.animal_ids.includes(id)));
  }
  /** The animals being milked first, and last any chosen one that is no longer in the herd list. */
  protected choosable(l: FeedLine): string[] {
    const { herd, milking } = this.suggestions();
    return [...new Set([...milking.map((a) => a.id), ...herd.map((a) => a.id), ...l.animal_ids])];
  }
  /** Names repeat in this herd, so the number always comes first. */
  protected animalName(id: string): string {
    const name = this.suggestions().herd.find((a) => a.id === id)?.name;
    return name ? id + ' ' + name : id;
  }
  /** Somebody is named, so saving says these animals were fed. */
  protected namesAnimals(): boolean {
    return this.draft.lines.some((l) => l.animal_ids.length > 0);
  }
  toggleAnimal(l: FeedLine, id: string) {
    l.animal_ids = l.animal_ids.includes(id)
      ? l.animal_ids.filter((x) => x !== id)
      : [...l.animal_ids, id];
  }
  recipientNames(l: FeedLine) {
    return l.animal_ids.map((id) => this.animalName(id)).join(', ');
  }
  private purchaseName(id: string | null): string {
    const p = this.purchases().find((x) => x.id === id);
    return p ? 'Purchase of ' + feedDelivery(p) : 'A purchase no longer listed';
  }
  sourceNames(l: FeedLine) {
    return l.sources
      .map((s) =>
        s.kind === 'crop'
          ? 'Own crop: ' + (this.crops().find((c) => c.id === s.ref_id)?.label ?? s.ref_id)
          : s.kind === 'purchase'
            ? this.purchaseName(s.ref_id)
            : feedLabel(s.kind) + ' source',
      )
      .join('; ');
  }
  reviewDraft() {
    this.localError = '';
    if (!this.writer.meaningful()) {
      this.localError = 'No changes to save.';
      return;
    }
    const problem = dayProblem(this.draft, this.items());
    if (problem) {
      // A saved line is folded; its field has to be on screen before it can take the caret.
      const line = /\d+$/.exec(problem.field)?.[0];
      const folds = this.host.nativeElement.querySelectorAll('[data-role="feeding-line"]');
      if (line !== undefined && folds[+line]) (folds[+line] as HTMLDetailsElement).open = true;
      // The write lock puts a refusal beside its field and moves the caret there.
      this.state.error.set(new ApiError({ error: 'incomplete_day', ...problem }, true));
      return;
    }
    this.clearRefusal();
    // Left unanswered is not known, and the check says so before it is saved.
    for (const l of this.draft.lines) l.recipients ||= 'unspecified';
    this.review = true;
    setTimeout(() => {
      const heading = this.host.nativeElement.querySelector('form h3') as HTMLElement | null;
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
    });
  }
  async save() {
    if (
      !this.session.ready() ||
      this.state.submitting() ||
      this.nested ||
      !this.review ||
      this.savedView ||
      (!this.writer.meaningful() && !this.state.uncertain())
    )
      return;
    const r = await this.state.runRequest(
      () =>
        [
          'daily' + (this.originalId ? '/' + this.originalId : ''),
          // The check names every animal beside the button that saves, so saving confirms them.
          { ...this.draft, lines: this.draft.lines.map((l) => ({ ...l, recipients_confirmed: true })), ...this.session.provenance() },
        ] as const,
      (request, key) => this.api.feedWrite<FeedRecord>(request[0], request[1], key),
    );
    if (r) {
      this.log.announce(
        `Feed ${r.completeness === 'partial' ? 'partially ' : ''}recorded for ${feedDay(r.on)}.`,
      );
      this.writer.accept();
      // Stay on the day: it now shows as saved, which is the confirmation. The
      // session board and Today re-read on the write.
      await this.load();
      this.changeDetector.markForCheck();
    }
  }
  private readonly changeDetector = inject(ChangeDetectorRef);
  readonly nestedEditor = viewChild<FeedEditor>('nestedEditor');
  readonly nestedItemEditor = viewChild<FeedEditor>('nestedItemEditor');
  async openNestedItem() {
    const editor = this.nestedItemEditor();
    if (editor && !(await editor.writer.transition(() => {}))) return;
    this.nestedItem = true;
    this.changeDetector.markForCheck();
  }
  async openNested(entity: string) {
    const editor = this.nestedEditor();
    if (editor && !(await editor.writer.transition(() => {}))) return;
    this.nested = entity;
    this.changeDetector.markForCheck();
    requestAnimationFrame(() => {
      const slot = this.host.nativeElement.querySelector('[data-editor-slot="nested"]') as HTMLElement | null;
      slot?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      (slot?.querySelector('input, select, textarea') as HTMLElement | null)?.focus({ preventScroll: true });
    });
  }
  async nestedSaved(r: FeedRecord) {
    if (this.nested === 'purchases') this.purchaseSaved.set(r.id);
    this.nested = '';
    await this.catalogues();
  }
  async itemSaved(r: FeedRecord) {
    this.nestedItem = false;
    await this.catalogues();
  }
  async loadLatest() {
    const generation = ++this.latestGeneration;
    this.latest.set(null); this.localError = '';
    const on = this.draft.on;
    try {
      const latest = await this.api.feedGet<FeedRecord | null>('daily/on/' + on);
      if (generation !== this.latestGeneration || on !== this.draft.on) return;
      this.latest.set(latest);
      if (!latest)
        this.localError = 'This date no longer has a saved account. Your draft is preserved.';
    } catch (e) {
      if (generation === this.latestGeneration && on === this.draft.on) this.localError = errorText(e);
    } finally {
      this.changeDetector.markForCheck();
    }
  }
  readonly revisions = signal<FeedRevision[]>([]);
  readonly historyError = signal('');
  protected readonly recordName: FeedNames = (kind, id) => {
    if (kind === 'purchase') {
      const p = this.purchases().find((x) => x.id === id);
      return p ? 'purchase of ' + feedDelivery(p) : 'a purchase no longer listed';
    }
    const r = (kind === 'item' ? this.items() : this.crops()).find((x) => x.id === id);
    return r?.label ?? `a ${kind} no longer listed`;
  };
  /** What somebody else saved while this draft was open. */
  protected latestChanges(): FeedChange[] {
    return feedChanges(this.originalRecord, this.latest(), this.recordName);
  }
  async showRevisions() {
    const generation = ++this.revisionsGeneration;
    const id = this.originalId;
    this.revisions.set([]); this.historyError.set('');
    try {
      const revisions = await this.api.feedGet<FeedRevision[]>('daily/' + id + '/revisions');
      if (generation === this.revisionsGeneration && id === this.originalId) this.revisions.set(revisions);
    } catch (e) {
      if (generation === this.revisionsGeneration && id === this.originalId) this.historyError.set(errorText(e));
    } finally {
      this.changeDetector.markForCheck();
    }
  }
  async adoptLatest() {
    const r = this.latest();
    const generation = this.latestGeneration;
    if (r)
      await this.writer.transition(() => {
        if (generation !== this.latestGeneration || this.latest() !== r) return;
        this.originalRecord = structuredClone(r);
        this.savedView = true;
        this.draft = { ...blankFeed(), ...structuredClone(r) };
        this.originalId = r.id;
        this.review = true;
        this.state.reset();
        this.latest.set(null);
      });
  }
  async confirmRemoval() {
    if (this.state.locked()) return;
    if (this.draftRegistry.hasChanges() && !(await this.draftRegistry.request())) return;
    if (
      !(await this.draftRegistry.confirm(
        'Remove feeding summary?',
        feedDay(this.draft.on) + '. The audit trail remains. This date returns to not recorded.',
        'Remove summary',
      ))
    )
      return;
    this.removing = true;
    await this.remove();
  }
  async remove() {
    if (!this.session.ready() || this.state.submitting()) return;
    const r = await this.state.runRequest(
      () =>
        [
          'daily/' + this.originalId + '/delete',
          { revision: this.draft.revision, ...this.session.provenance() },
        ] as const,
      (request, key) => this.api.feedWrite<FeedRecord>(request[0], request[1], key),
    );
    if (r) {
      this.log.announce('Removed feeding summary; audit trail retained.');
      this.writer.accept();
      await this.router.navigate(['/feed/daily']);
    }
  }
}
