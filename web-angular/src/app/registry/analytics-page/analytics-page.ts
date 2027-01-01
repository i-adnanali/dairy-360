import { Segmented } from "../../ui/selection";
import { ChartPanel, ChartDataTable } from "../../ui/reporting";
import { Cell } from "../../ui/cell";
import { Certainty, Qualifier, type CertaintyState } from "../../ui/certainty";
import { ScrollRegion } from "../../ui/scroll-region";
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { BaseChartDirective } from 'ng2-charts';
import type { ChartConfiguration } from 'chart.js';
import type { AnalyticsReport, CostRow, CostTotals, Coverage, DayNote, MilkMetrics, MilkOut, MoneyMonth, MonthRow, AnalyticsBucket, ProductionRow, TakerRow } from '@dairy/shared';
import { Theme } from "../../core/theme";
import { RegistryApi } from "../api";
import { WriteLog } from "../after-write";
import { urlParams } from "../url-state";
import { returnPlace } from "../return-place";
import { farmToday } from "../today";
import { MonthDownload } from "../month-download/month-download";
import { ShellActions } from "../navigation";
import { Pagination } from "../../ui/pagination/pagination";
import { Button } from "../../ui/button";
import { PageHeading, SectionHeading } from "../../ui/heading";
import { StatusBadge } from "../../ui/surface";
import { HelpText, TextLink } from "../../ui/text";
import { farmMoment } from "../today";
import { feedDay, feedLabel, feedWeekday } from "../feed-format";
import { formatMinor } from "../money";

/** Where the reader was, for Back from a linked record: how far down, and the days table. */
const place = { top: 0, table: false };

/** One figure at one certainty, with the qualifier §6.1 puts after it. */
export interface Amount {
  text: string;
  state: CertaintyState;
  label: string | null;
  qualifier: string;
}

/**
 * The period /analytics opens on. A week, as before -- but on a Monday the
 * current week has nothing in it yet (an empty chart, "No records" four
 * times), so Monday opens on the week that just ended.
 */
export function defaultAnalyticsDay(today: string = farmToday()): string {
  if (feedWeekday(today) !== 'Mon') return today;
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

@Component({
  selector: 'app-analytics-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Segmented, ChartPanel, ChartDataTable,
    Cell,
    Certainty,
    Qualifier,
    ScrollRegion,
    DecimalPipe,
    NgTemplateOutlet,
    RouterLink,
    BaseChartDirective,
    Pagination,
    Button,
    PageHeading,
    SectionHeading,
    StatusBadge,
    HelpText,
    TextLink,
  ],
  templateUrl: './analytics-page.html',
  styleUrl: './analytics-page.css',
  host: { '(document:keydown)': 'onKey($event)' },
})
export class AnalyticsPage {
  protected bucketIndex() {
    return this.report()?.buckets.findIndex(b => b.on === this.q().detailOn && b.session === (this.q().detailSession || 'all')) ?? -1;
  }
  protected moveBucket(delta: number) {
    const buckets = this.report()?.buckets ?? [];
    const next = buckets[this.bucketIndex() + delta];
    if (next) this.change({ detailOn: next.on, detailSession: next.session }, false);
  }

  /** The day (or, in the day view, the session) picked on the chart. Applies to the WHOLE page. */
  readonly selected = computed<AnalyticsBucket | null>(() => {
    const q = this.q();
    if (!q.detailOn) return null;
    return this.report()?.buckets.find((b) => b.on === q.detailOn && b.session === (q.detailSession || 'all')) ?? null;
  });
  /** The figures follow the selection: the period's totals, or the picked bucket's own. */
  readonly shown = computed<MilkMetrics | null>(() => this.selected() ?? this.report()?.metrics ?? null);
  /** Milk out and sales for what is shown: the picked day's, or the period's. */
  readonly shownOut = computed<MilkOut | null>(() => {
    const m = this.report()?.milkOut;
    return m ? ((this.selected() && m.detail) || m.period) : null;
  });
  /**
   * Whether any milking in the period was measured. Without one, the figures, the
   * legend and the columns about measured milk would all be empty, so none shows.
   */
  readonly hasProduction = computed(() => {
    const m = this.report()?.metrics;
    return !!m && ((m.produced ?? 0) > 0 || m.coverage.measured > 0);
  });
  /** The milkings that were answered without litres, in words; '' when none was answered. */
  protected unmeasuredMilkings(): string {
    const c = this.shown()?.coverage;
    if (!c) return '';
    return [
      c.unmeasured ? `${c.unmeasured} milked, not measured` : '',
      c.notMilked ? `${c.notMilked} not milked` : '',
      c.unexpected ? `${c.unexpected} outside the roster` : '',
    ].filter(Boolean).join(' · ');
  }
  private answered(c: Coverage): number {
    return c.measured + c.unmeasured + c.notMilked + c.unexpected;
  }
  /** One session's milk is on show, by the filter or by a pick. Costs have no session. */
  readonly oneSession = computed(() => this.q().session !== 'all' || (this.selected()?.session ?? 'all') !== 'all');
  protected selectBucket(b: AnalyticsBucket) {
    const same = this.selected()?.key === b.key;
    this.change(same ? { detailOn: '', detailSession: '' } : { detailOn: b.on, detailSession: b.session }, false);
  }
  protected clearSelection() {
    this.change({ detailOn: '', detailSession: '' }, false);
  }
  protected readonly views = [
    { value: 'day', label: 'Day' },
    { value: 'week', label: 'Week' },
    { value: 'month', label: 'Month' },
  ];
  protected readonly sessions = [
    { value: 'all', label: 'Both sessions' },
    { value: 'morning', label: 'Morning' },
    { value: 'evening', label: 'Evening' },
  ];
  /** "Sun 8 Nov", "Week of 2–8 Nov", "November 2026" -- what the period IS, in words. */
  protected periodLabel(): string {
    const r = this.report(), q = this.q();
    const from = r?.scope.view === q.view ? r.scope.from : undefined;
    const to = r?.scope.view === q.view ? r.scope.to : undefined;
    if (q.view === 'day') return `${feedWeekday(q.on)} ${feedDay(q.on)}`;
    if (q.view === 'month') {
      const [y, m] = q.on.split('-');
      return `${MONTHS[Number(m) - 1]} ${y}`;
    }
    if (!from || !to || q.on < from || q.on > to) return 'Week of ' + feedDay(q.on);
    const sameMonth = from.slice(0, 7) === to.slice(0, 7);
    return `Week of ${sameMonth ? Number(from.slice(8)) : feedDay(from)}–${feedDay(to)}`;
  }
  protected periodNoun(): string {
    return this.q().view === 'day' ? 'day' : this.q().view;
  }
  /** The picked day by name, with the session when the filter leaves only one of it. */
  protected pickName(b: { on: string; session: string }): string {
    return this.bucketName(b.session === 'all' ? { on: b.on, session: this.q().session } : b);
  }
  /** What the tables below the chart cover, said where each table is. */
  protected detailScope(): string {
    const sel = this.selected();
    if (sel) return `${this.pickName(sel)} only`;
    const session = this.q().session;
    return this.periodLabel() + (session === 'all' ? '' : ` · ${feedLabel(session)} only`);
  }
  /** "Wed 4 Nov", "Wed 4 Nov · Morning", or "Morning" in the day view. */
  protected bucketName(b: { on: string; session: string }, withDay = true): string {
    const day = `${feedWeekday(b.on)} ${feedDay(b.on)}`;
    const session = b.session === 'all' ? '' : feedLabel(b.session);
    if (!withDay) return session || day;
    return session ? `${day} · ${session}` : day;
  }
  protected sortBy(column: string) {
    const q = this.q();
    const direction = q.sort === column ? (q.direction === 'asc' ? 'desc' : 'asc') : column === 'identifier' ? 'asc' : 'desc';
    this.change({ sort: column, direction }, false);
  }
  protected ariaSort(column: string): 'ascending' | 'descending' | null {
    return this.q().sort === column ? (this.q().direction === 'asc' ? 'ascending' : 'descending') : null;
  }
  /**
   * Days (or sessions) with something still to record, newest first, each with
   * the sheet that answers it. A picked day narrows it like everything else.
   */
  readonly toReview = computed(() => {
    const sel = this.selected()?.key;
    return [...(this.report()?.buckets ?? [])]
      .filter((b) => !sel || b.key === sel)
      .map((b) => ({
        b,
        milking: b.coverage.missing + b.coverage.pending,
        dispatch: b.dispatchMissing + b.dispatchPending,
      }))
      .filter((x) => x.milking + x.dispatch > 0)
      .sort((a, z) => (a.b.key < z.b.key ? 1 : -1));
  });
  readonly showAllReview = signal(false);
  readonly reviewShown = computed(() => (this.showAllReview() ? this.toReview() : this.toReview().slice(0, 6)));
  /**
   * The sessions a "Still to record" link should open: only those with
   * answers missing. A day used to offer both, so "Morning" opened a sheet
   * that was already saved.
   */
  protected sessionsFor(b: AnalyticsBucket, kind: 'milking' | 'dispatch'): ('morning' | 'evening')[] {
    if (b.session === 'morning' || b.session === 'evening') return [b.session];
    const missing = b.missingSessions?.[kind];
    const all: ('morning' | 'evening')[] = ['morning', 'evening'];
    return missing ? all.filter((s) => missing.includes(s)) : all;
  }
  protected sheetLabel(s: string, kind: 'milking' | 'dispatch', b: AnalyticsBucket): string {
    return `${feedLabel(s)} ${kind}, ${feedWeekday(b.on)} ${feedDay(b.on)}`;
  }

  private readonly api = inject(RegistryApi);
  private readonly writes = inject(WriteLog);
  private readonly theme = inject(Theme);
  private readonly shell = inject(ShellActions);
  private readonly dialog = inject(Dialog);
  readonly url = urlParams({
    view: 'week',
    on: defaultAnalyticsDay(),
    session: 'all',
    page: '1',
    pageSize: '25',
    sort: '',
    direction: '',
    detailOn: '',
    detailSession: '',
  });
  readonly q = computed(() => {
    const q = this.url.value();
    return { ...q, sort: q.sort || 'identifier', direction: q.direction || 'asc' };
  });
  private readonly place = returnPlace(place);
  readonly showData = signal(this.place.back && place.table);
  readonly report = signal<AnalyticsReport | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  private readonly revision = signal(0);
  private request = 0;
  /** The query the shown report answers. */
  private reportKey = '';
  readonly visiblePage = computed(() => this.report()!.production);
  constructor() {
    effect(() => void (place.table = this.showData()));
    effect(() => {
      this.revision();
      this.shell.recheck();
      this.writes.seq();
      void this.load(this.q());
    });
  }
  refresh() {
    this.revision.update((n) => n + 1);
  }
  /**
   * The last report STAYS on screen, dimmed and marked busy, while the next
   * one loads. Clearing it collapsed the page to "Loading…", so a sort or a
   * page click threw the reader back to the top and dropped focus. Only a
   * failure for a DIFFERENT query clears it: old figures must not sit under
   * new filters.
   */
  async load(q: Record<string, string>) {
    const request = ++this.request;
    const key = JSON.stringify(q);
    this.loading.set(true);
    this.error.set('');
    try {
      const r = await this.api.analytics(q);
      if (request !== this.request) return;
      this.report.set(r);
      this.reportKey = key;
      this.place.restore();
      if (r.production.page !== Number(q['page'])) this.url.set({ page: r.production.page === 1 ? '' : '' + r.production.page });
    } catch (e) {
      if (request === this.request) {
        this.error.set(e instanceof Error ? e.message : 'Could not load analytics.');
        if (this.reportKey !== key) this.report.set(null);
      }
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }
  change(patch: Partial<ReturnType<typeof this.q>>, clearDetail = true) {
    this.url.set({
      ...patch,
      page: '',
      ...(clearDetail ? { detailOn: '', detailSession: '' } : {}),
    });
  }
  /** Another length of period, around the day picked on the chart. In the day view the day IS the pick. */
  protected setView(view: string) {
    const { view: was, detailOn } = this.q();
    const day = was === 'day' ? '' : detailOn;
    this.change({ view, ...(day ? { on: day } : {}) }, !day || view === 'day');
  }
  /** A picked day stays picked for one session of it. In the day view the pick is a session, which this replaces. */
  protected setSession(session: string) {
    this.change({ session }, this.q().view === 'day');
  }
  /** The period on show holds today or comes after it: there is no later one to read. */
  protected atLatest(): boolean {
    const { view, on } = this.q(), today = farmToday();
    if (view === 'month') return on.slice(0, 7) >= today.slice(0, 7);
    return (view === 'week' ? monday(on) : on) >= (view === 'week' ? monday(today) : today);
  }
  /** Back to the period that holds today, from one that has not started. */
  protected goToToday() {
    this.change({ on: farmToday() });
  }
  step(n: number) {
    const d = new Date(this.q().on);
    if (!Number.isFinite(d.getTime()) || (n > 0 && this.atLatest())) return;
    if (this.q().view === 'month') {
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + n);
    } else d.setUTCDate(d.getUTCDate() + n * (this.q().view === 'week' ? 7 : 1));
    const on = d.toISOString().slice(0, 10), today = farmToday();
    // Seven days on can pass today and still be this week.
    this.change({ on: n > 0 && on > today ? today : on });
  }

  // ---- The date field ----------------------------------------------------
  // The browser reports a typed date after every key: 0002 on the way to 2026,
  // and nothing at all while it is incomplete. So a typed date is shown while it
  // is typed and taken on Enter or on leaving the field; one picked from the
  // calendar is taken at once.
  readonly typing = signal(false);
  protected readonly firstDate = '2000-01-01';
  protected lastDate(): string {
    return farmToday();
  }
  protected onDateKey(e: KeyboardEvent, input: HTMLInputElement) {
    if (e.key === 'Enter') this.takeDate(input);
    else if (e.key === 'Escape') this.resetDate(input);
    else if (!e.altKey && !e.ctrlKey && !e.metaKey && /^(\d|Backspace|Delete|ArrowUp|ArrowDown)$/.test(e.key)) this.typing.set(true);
  }
  protected onDateChange(input: HTMLInputElement) {
    if (!this.typing()) this.takeDate(input);
  }
  protected takeDate(input: HTMLInputElement) {
    const on = input.value;
    if (on < this.firstDate || on === this.q().on) return this.resetDate(input);
    this.typing.set(false);
    this.change({ on });
  }
  private resetDate(input: HTMLInputElement) {
    this.typing.set(false);
    input.value = this.q().on;
  }
  /** `[` and `]` step the period, as the buttons' titles say. Never while typing. */
  protected onKey(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || (e.key !== '[' && e.key !== ']')) return;
    const t = e.target instanceof HTMLElement ? e.target : null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (t?.closest('[role="dialog"]')) return;
    e.preventDefault();
    this.step(e.key === '[' ? -1 : 1);
  }
  /** Starts on the month being viewed when that month is finished; otherwise the server picks the last finished one. */
  protected downloadMonth() {
    const { view, on } = this.q();
    const viewed = view === 'month' && this.report()?.milkOut.months.find((m) => m.month === on.slice(0, 7) && !m.inProgress);
    MonthDownload.open(this.dialog, viewed ? viewed.month : null);
  }
  updated(value: string) {
    return farmMoment(value);
  }
  litres(n: number | null) {
    return n === null
      ? 'Not available'
      : new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(n).replace('-', '\u2212') + ' L';
  }
  production(n: number | null, c: Coverage) {
    if (n !== null) return this.litres(n);
    return c.measured + c.unmeasured + c.notMilked + c.unexpected > 0
      ? 'No measurements'
      : 'No records';
  }
  dispatch(m: MilkMetrics) {
    return m.dispatched !== null
      ? this.litres(m.dispatched)
      : m.dispatchRows === 0
        ? 'No records'
        : 'Not available';
  }

  // ---- Certainty ---------------------------------------------------------
  // §6: an answer is words, only the absence of an answer is a dash, and a
  // total built from incomplete records is not drawn as a known figure.
  private milkShort(c: Coverage) {
    return c.missing + c.pending + c.unmeasured > 0;
  }
  private dispatchShort(m: MilkMetrics) {
    return m.dispatchMissing + m.dispatchPending > 0;
  }
  private known(n: number, partial: boolean): Amount {
    return partial
      ? { text: this.litres(n), state: 'approximate', label: null, qualifier: 'partial' }
      : { text: this.litres(n), state: 'known', label: null, qualifier: '' };
  }
  private static readonly NONE = (label: string): Amount => ({ text: '–', state: 'no-record', label, qualifier: '' });
  private static readonly ABSENT = (text: string): Amount => ({ text, state: 'absent', label: text, qualifier: '' });
  protected producedAmount(n: number | null, c: Coverage): Amount {
    if (n !== null) return this.known(n, this.milkShort(c));
    return this.production(null, c) === 'No records' ? AnalyticsPage.NONE('No records') : AnalyticsPage.ABSENT('No measurements');
  }
  protected dispatchAmount(m: MilkMetrics): Amount {
    if (m.dispatched !== null) return this.known(m.dispatched, this.dispatchShort(m));
    return m.dispatchRows === 0 ? AnalyticsPage.NONE('No records') : AnalyticsPage.ABSENT('Not available');
  }
  /** Sold or not sold: missing when no dispatch was recorded, never 0 L. */
  protected partAmount(n: number | null, m: MilkMetrics): Amount {
    return n === null ? AnalyticsPage.NONE('No dispatch recorded') : this.known(n, this.dispatchShort(m));
  }

  // ---- Milk out and sales ------------------------------------------------
  protected outAmount(n: number | null, o: MilkOut): Amount {
    return n === null ? AnalyticsPage.NONE('No dispatch recorded') : this.known(n, o.missing > 0);
  }
  /** Sales, or why there are none: a sum that leaves milk out is not shown as the sales. */
  protected salesAmount(o: { salesMinor: number | null; unpricedLitres?: number; missing?: number; dispatchMissing?: number }): Amount {
    if (o.salesMinor === null) {
      return o.unpricedLitres === undefined || o.unpricedLitres > 0
        ? AnalyticsPage.ABSENT('Price missing')
        : AnalyticsPage.NONE('No dispatch recorded');
    }
    const partial = (o.missing ?? o.dispatchMissing ?? 0) > 0;
    return { text: formatMinor(o.salesMinor), state: partial ? 'approximate' : 'known', label: null, qualifier: partial ? 'partial' : '' };
  }
  protected priceAmount(minor: number | null): Amount {
    return minor === null ? AnalyticsPage.NONE('No price') : { text: formatMinor(minor), state: 'known', label: null, qualifier: '' };
  }
  protected shareAmount(o: MilkOut): Amount {
    return o.soldPct === null ? AnalyticsPage.NONE('No dispatch recorded') : { text: this.percent(o.soldPct), state: 'known', label: null, qualifier: '' };
  }
  protected percent(n: number | null): string {
    return n === null ? '–' : `${Math.round(n)}%`;
  }
  /** One decimal: an average to the hundredth of a litre is noise. */
  protected litres1(n: number): string {
    return this.litres(Math.round(n * 10) / 10);
  }
  protected perDayNote(o: MilkOut): string {
    if (o.dispatched === null) return 'No dispatch recorded';
    if (this.selected() || this.q().view === 'day') return 'sold, kept and given away';
    return o.litresPerDay === null ? 'No finished day yet' : `${this.litres1(o.litresPerDay)} a day`;
  }
  protected salesNote(o: MilkOut): string {
    if (o.unpricedLitres > 0) return `${this.litres(o.unpricedLitres)} sold without a price`;
    if (o.sold === null) return 'No dispatch recorded';
    return `${this.litres(o.sold)} sold`;
  }
  /** " · up 33%" for the whole period only; a picked day has nothing to compare with. */
  protected changeNote(key: 'litresPct' | 'salesPct' | 'pricePct' | 'soldPoints'): string {
    const n = this.selected() ? null : (this.report()?.milkOut.comparison[key] ?? null);
    if (n === null) return '';
    const whole = Math.round(Math.abs(n));
    if (!whole) return ' · about the same';
    return ` · ${n > 0 ? 'up' : 'down'} ${whole}${key === 'soldPoints' ? (whole === 1 ? ' point' : ' points') : '%'}`;
  }
  readonly compared = computed(() => !this.selected() && !!this.report() && this.report()!.milkOut.comparison.reason === null);
  protected comparisonNote(): string {
    if (this.selected()) return `Clear the picked ${this.q().view === 'day' ? 'session' : 'day'} to compare with the previous ${this.periodNoun()}.`;
    const c = this.report()?.milkOut.comparison;
    if (!c) return '';
    return c.reason
      ? `Not compared with the previous ${this.periodNoun()}: ${c.reason}.`
      : `Changes compare the daily average of ${this.span(c.from, c.to)} with ${this.span(c.previousFrom, c.previousTo)}.`;
  }
  protected perDayChange(t: TakerRow): string {
    if (t.litresPerDay === null || t.previousLitresPerDay === null) return '–';
    const now = this.litres1(t.litresPerDay), before = this.litres1(t.previousLitresPerDay);
    return now === before ? `${now}, no change` : `${before.replace(' L', '')} → ${now}`;
  }
  protected kindLabel(t: TakerRow): string {
    return { dodhi: 'Dodhi', household: 'Household', shop: 'Shop', home: 'Kept at home', staff: 'Staff' }[t.kind] ?? 'Other';
  }
  protected dayName(on: string): string {
    return `${feedWeekday(on)} ${feedDay(on)}`;
  }
  readonly notes = computed<DayNote[]>(() => {
    const sel = this.selected();
    return (this.report()?.milkOut.notes ?? []).filter((n) => !sel || n.on === sel.on);
  });
  readonly showAllNotes = signal(false);
  readonly notesShown = computed(() => (this.showAllNotes() ? this.notes() : this.notes().slice(0, 5)));
  protected noteWho(n: DayNote): string {
    if (n.litres !== null) return `${n.names[0]}: ${this.litres(n.litres)}`;
    return n.names.length > 2 ? `${n.names.length} took none` : `${n.names.join(' and ')} took none`;
  }
  // ---- Costs -------------------------------------------------------------
  /** A cost, marked partial when a price or somebody's wage is known to be missing. */
  protected costAmount(n: number | null, gaps: { unpriced?: number; wagesMissing?: number }): Amount {
    if (n === null) {
      return gaps.unpriced
        ? AnalyticsPage.ABSENT('Price missing')
        : gaps.wagesMissing
          ? AnalyticsPage.ABSENT('Not entered')
          : AnalyticsPage.NONE('None recorded');
    }
    const partial = !!gaps.unpriced || !!gaps.wagesMissing;
    return { text: formatMinor(n), state: partial ? 'approximate' : 'known', label: null, qualifier: partial ? 'partial' : '' };
  }
  /**
   * The strip's figure: its note says what is missing, so "partial" is not repeated
   * beside it. Beside one session's sales the whole day's costs would read as a loss.
   */
  protected costHeadline(c: CostTotals): Amount {
    if (this.oneSession()) return AnalyticsPage.ABSENT('Not split');
    return { ...this.costAmount(c.totalMinor, c), qualifier: '' };
  }
  /** What the total is made of, so feed alone is not read as every cost. */
  protected costsNote(c: CostTotals): string {
    if (this.oneSession()) return 'see Costs below, for both sessions';
    const parts = [c.feedMinor !== null && 'feed', c.wagesMinor !== null && 'wages', c.cropsMinor !== null && 'crops'].filter(Boolean);
    const made = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts.length ? `${parts[0]} only` : 'nothing recorded';
    return made + (c.wagesMissing ? ' · wages not entered' : '') + (c.unpriced ? ' · a price is missing' : '');
  }
  /** The period in words. A cost belongs to a day, so a picked session is its day. */
  protected costScope(): string {
    const sel = this.selected();
    return (sel ? this.dayName(sel.on) : this.periodLabel()) + (this.oneSession() ? ' · both sessions' : '');
  }
  protected costKind(c: CostRow): string {
    return { feed: 'Feed', wages: 'Payroll', crop: 'Crop' }[c.kind];
  }
  /**
   * What the record's page should open on. Payroll opens on the current month, so
   * the link names the month the wages are for; purchases open on every feed, so
   * it names this one and the dates its cost is counted over.
   */
  protected costParams(c: CostRow): { item?: string; from: string; to: string } | null {
    if (c.kind === 'feed') {
      const day = this.selected()?.on, scope = this.report()!.scope;
      return { item: c.id, from: day ?? scope.from, to: day ?? scope.to };
    }
    if (!c.month) return null;
    const [y, m] = c.month.split('-').map(Number);
    return { from: `${c.month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
  }
  protected costLink(c: CostRow): string[] {
    return c.kind === 'wages' ? ['/labour/payroll'] : c.kind === 'crop' ? ['/feed/crops', c.id] : ['/feed/purchases'];
  }
  /** A buyer's page lists every month from the first: this is the one being looked at. */
  protected buyerMonth(): { month: string } {
    return { month: (this.selected()?.on ?? this.q().on).slice(0, 7) };
  }
  protected costCount(c: CostRow): string {
    const [one, many] = { feed: ['purchase', 'purchases'], wages: ['person', 'people'], crop: ['expense', 'expenses'] }[c.kind];
    return `${c.count} ${c.count === 1 ? one : many}`;
  }
  protected costUnit(c: CostRow): string {
    return c.unitCostMinor === null ? '–' : `${formatMinor(c.unitCostMinor)} / ${c.unit}`;
  }
  protected costShare(c: CostRow): string {
    const all = this.report()?.costs.totals;
    return !all?.totalMinor || all.unpriced || c.amountMinor === null ? '–' : this.percent((100 * c.amountMinor) / all.totalMinor);
  }
  /** What is known to be missing or left out, each in a sentence. */
  readonly costGaps = computed<string[]>(() => {
    const c = this.report()?.costs;
    if (!c) return [];
    const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
    const month = this.q().view === 'month' && !this.selected();
    return [
      c.totals.wagesMissing && `Wages are not entered for ${n(c.totals.wagesMissing, 'person', 'people')}, so the total is not complete.`,
      month && c.totals.feedMinor === null && !c.totals.unpriced && 'No feed purchase is recorded for this month.',
      c.totals.unpriced && `${n(c.totals.unpriced, 'feed purchase has', 'feed purchases have')} no price and ${c.totals.unpriced === 1 ? 'is' : 'are'} left out of the total.`,
      c.wagesLeftOut && 'Wages are entered by the month, so they show in the month view only.',
      c.monthOnlyLeftOut && `${n(c.monthOnlyLeftOut, 'feed purchase is', 'feed purchases are')} dated only by month, so ${c.monthOnlyLeftOut === 1 ? 'it shows' : 'they show'} in the month view only.`,
    ].filter((s): s is string => !!s);
  });
  /** A cost has no session, so beside one session's milk it would mislead. */
  readonly monthCosts = computed(() => this.q().session === 'all');
  readonly monthCrops = computed(() => !!this.report()?.milkOut.months.some((m) => m.costs.cropsMinor !== null));
  protected monthName(month: string): string {
    const [y, m] = month.split('-');
    return `${MONTHS[Number(m) - 1]} ${y}`;
  }
  protected monthsScope(): string {
    const session = this.q().session;
    return 'Up to 12 months' + (session === 'all' ? '' : ` · ${feedLabel(session)} only`);
  }
  protected monthPicked(m: { month: string }): boolean {
    return this.q().view === 'month' && this.q().on.slice(0, 7) === m.month;
  }
  /** A link, so a month can open in its own tab. Keeps the session being looked at. */
  protected monthParams(m: { month: string }) {
    const session = this.q().session;
    return { view: 'month', on: m.month + '-01', ...(session === 'all' ? {} : { session }) };
  }
  protected monthWidth(m: MonthRow): number {
    const max = Math.max(...(this.report()?.milkOut.months ?? []).map((x) => x.litresPerDay ?? 0));
    return max && m.litresPerDay ? (100 * m.litresPerDay) / max : 0;
  }
  // ---- Money owed --------------------------------------------------------
  /** An advance stands beside what is owed: it does not settle another buyer's debt. */
  protected owedAmount(n: number | null, advance: number): Amount {
    if (n === null) return AnalyticsPage.NONE('Nothing recorded before');
    return { text: formatMinor(n), state: 'known', label: null, qualifier: advance ? `${formatMinor(advance)} paid in advance` : '' };
  }
  protected soldAmount(m: MoneyMonth): Amount {
    if (m.soldMinor === null) return AnalyticsPage.NONE('No sale recorded');
    if (!m.soldMinor && m.unpriced) return AnalyticsPage.ABSENT('Price missing');
    const partial = m.unpriced + m.missing > 0;
    return { text: formatMinor(m.soldMinor), state: partial ? 'approximate' : 'known', label: null, qualifier: partial ? 'partial' : '' };
  }
  /** Money that came in. An adjustment is not, but without it the row would not add up. */
  protected receivedAmount(m: MoneyMonth): Amount {
    const a = m.adjustedMinor;
    const qualifier = !a ? '' : a > 0 ? `${formatMinor(a)} taken off by adjustment` : `${formatMinor(-a)} added by adjustment`;
    return { ...(m.receivedMinor === null ? AnalyticsPage.NONE('None recorded') : this.priceAmount(m.receivedMinor)), qualifier };
  }
  /** Only claims about milkings when there are milkings to claim about. */
  protected nothingToRecord(): string {
    const sel = this.selected();
    const scope = sel ? this.pickName(sel) : `this ${this.periodNoun()}`;
    if (!this.shownOut() || this.shownOut()!.dispatched === null) return `Nothing is recorded for ${scope}, and no regular buyer was expected.`;
    return this.shown()?.coverage.expected
      ? `Nothing: every expected milking and every regular buyer has an answer for ${scope}.`
      : `Nothing: every regular buyer has an answer for ${scope}.`;
  }
  protected differenceAmount(m: MilkMetrics): Amount {
    if (m.difference === null) return AnalyticsPage.ABSENT('Not available');
    return this.known(m.difference, this.milkShort(m.coverage) || this.dispatchShort(m));
  }
  /** Litres per measured milking: what lets two animals be compared. */
  protected perMilking(a: ProductionRow): Amount {
    if (a.litres === null || !a.coverage.measured) return AnalyticsPage.NONE('No measured milking');
    return this.known(Math.round((a.litres / a.coverage.measured) * 10) / 10, false);
  }
  protected soldNote(o: MilkOut): string {
    if (o.nonSale === null) return 'No dispatch recorded';
    return `${this.litres(o.nonSale)} not sold`;
  }

  differenceNote(m: MilkMetrics) {
    const c = m.coverage;
    const partial =
      c.missing +
      c.unmeasured +
      c.pending +
      c.unexpected +
      c.uncertain +
      m.dispatchMissing +
      m.dispatchPending;
    const reason = this.reasons(m.unavailableReasons);
    if (m.difference === null)
      return (
        'Difference unavailable' +
        (reason ? ': ' + reason : '; insufficient comparable records') +
        '.'
      );
    return (
      (partial
        ? 'Partial coverage; not evidence of loss or surplus.'
        : 'Recorded coverage only; retained milk and occasional dispatch may be unrecorded.') +
      (reason ? ' Not complete: ' + reason + '.' : '')
    );
  }
  /** What a screen reader hears on a day button: words, not "2026-11-04, all". */
  bucketLabel(b: AnalyticsBucket) {
    const milk = this.hasProduction() ? `, measured ${this.production(b.produced, b.coverage)}. ${this.coverageText(b.coverage)}` : '';
    return `${this.bucketName(b)}: milk out ${this.dispatch(b)}, sold ${this.litres(b.sold)}${milk}`;
  }
  /**
   * Only what is actually short, in plain words. Approximate roster dates are
   * a fact about the herd, not about a row: they are said once, beside the
   * Coverage figure and in the caveats, not repeated on every line.
   */
  coverageText(c: Coverage) {
    const parts = [
      c.missing ? `${c.missing} missing` : '',
      c.pending ? `${c.pending} not yet recorded` : '',
      c.unmeasured ? `${c.unmeasured} unmeasured` : '',
      c.notMilked ? `${c.notMilked} not milked` : '',
      c.unexpected ? `${c.unexpected} outside the roster` : '',
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'Nothing missing';
  }
  /** What a row is short of: milkings, buyers' answers, or both. */
  protected shortText(m: MilkMetrics): string {
    const milk = this.coverageText(m.coverage);
    const n = m.dispatchMissing + m.dispatchPending;
    const buyers = n ? `${n} buyer ${n === 1 ? 'answer' : 'answers'} missing` : '';
    return [milk === 'Nothing missing' ? '' : milk, buyers].filter(Boolean).join(' · ');
  }
  /**
   * Short standing for a row: what a badge can say in one word. It is about answers.
   * "Milked, not measured" is an answer, so it does not keep a day from being complete.
   */
  standing(m: MilkMetrics): { label: string; tone: 'success' | 'warning' | 'ended' } {
    const c = m.coverage;
    if (m.dispatched === null && !this.answered(c)) return { label: 'No records', tone: 'ended' };
    return c.missing + c.pending + c.unexpected + m.dispatchMissing + m.dispatchPending
      ? { label: 'Partial', tone: 'warning' }
      : { label: 'Complete', tone: 'success' };
  }
  /** "2–8 Nov" for the comparison sentence: §6.1, dates in words. */
  protected span(from: string | null, to: string | null): string {
    if (!from || !to) return '';
    if (from === to) return feedDay(from);
    return `${from.slice(0, 7) === to.slice(0, 7) ? Number(from.slice(8)) : feedDay(from)}–${feedDay(to)}`;
  }
  reasons(rs: string[]) {
    const labels: Record<string, string> = {
      incomplete_production: 'incomplete production',
      pending_production: 'production not yet recorded',
      unexpected_production: 'rows outside expected roster',
      approximate_roster_dates: 'approximate roster dates',
      incomplete_dispatch: 'standing dispatch records missing',
      pending_dispatch: 'standing dispatch not yet recorded',
      no_dispatch_records: 'no dispatch records',
      no_measurements: 'no measurements',
      zero_production: 'zero production',
      no_records: 'no elapsed records',
    };
    return rs.map((r) => labels[r] ?? r).join('; ');
  }
  readonly colors = computed(() => {
    this.theme.resolved();
    const css = getComputedStyle(document.documentElement);
    const v = (n: string) => css.getPropertyValue(n).trim();
    return {
      milk: `rgb(${v('--fill-brand')})`,
      milkSoft: `rgb(${v('--fill-brand')} / 0.25)`,
      milkFaint: `rgb(${v('--fill-brand')} / 0.1)`,
      dispatch: `rgb(${v('--text-secondary')})`,
      text: `rgb(${v('--text-muted')})`,
      grid: `rgb(${v('--border-hairline')})`,
      ink: `rgb(${v('--text-primary')})`,
    };
  });
  readonly chartData = computed<ChartConfiguration<'bar' | 'line'>['data']>(() => {
    const bs = this.report()?.buckets ?? [],
      c = this.colors(),
      sel = this.selected()?.key;
    // With a day picked, the other bars fade back so the pick reads at a glance.
    const bar = (label: string, key: 'sold' | 'nonSale', fill: string, faded: string) => ({
      type: 'bar',
      label,
      stack: 'out',
      data: bs.map((b) => b[key]),
      backgroundColor: bs.map((b) => (sel && b.key !== sel ? faded : fill)),
      borderColor: bs.map((b) => (b.key === sel ? c.ink : c.milk)),
      borderWidth: bs.map((b) => (b.key === sel ? 2 : 0)),
      maxBarThickness: 44,
      order: 2,
    });
    return {
      labels: bs.map((b) =>
        b.session === 'all'
          ? this.q().view === 'month' ? String(Number(b.on.slice(8))) : `${feedWeekday(b.on)} ${Number(b.on.slice(8))}`
          : feedLabel(b.session),
      ),
      datasets: [
        bar('Sold (L)', 'sold', c.milk, c.milkSoft),
        bar('Not sold (L)', 'nonSale', c.milkSoft, c.milkFaint),
        ...(this.hasProduction()
          ? [{
              type: 'line',
              label: 'Measured (L)',
              data: bs.map((b) => b.produced),
              borderColor: c.dispatch,
              backgroundColor: c.dispatch,
              borderDash: [5, 4],
              borderWidth: 2,
              pointRadius: 3,
              spanGaps: false,
              order: 1,
            }]
          : []),
      ],
    } as ChartConfiguration<'bar' | 'line'>['data'];
  });
  readonly chartOptions = computed<ChartConfiguration<'bar' | 'line'>['options']>(() => ({
    responsive: true,
    maintainAspectRatio: false,
    // The legend is drawn in HTML beside the heading; Chart.js drew the dashed
    // series as a scribbled block.
    // Both halves of a day answer one hover: the parts, then the total.
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          title: (items) => {
            const b = this.report()?.buckets[items[0]?.dataIndex ?? -1];
            return b ? this.bucketName(b) : '';
          },
          label: (item) => `${item.dataset.label?.replace(' (L)', '')}: ${item.raw === null ? 'no record' : this.litres(item.raw as number)}`,
          footer: (items) => {
            const b = this.report()?.buckets[items[0]?.dataIndex ?? -1];
            return b ? `Milk out: ${this.dispatch(b)}` : '';
          },
        },
      },
    },
    onHover: (e, els) => {
      const t = e.native?.target as HTMLElement | undefined;
      if (t) t.style.cursor = els.length ? 'pointer' : 'default';
    },
    scales: {
      x: { stacked: true, grid: { display: false }, ticks: { color: this.colors().text } },
      y: {
        stacked: true,
        beginAtZero: true,
        grid: { color: this.colors().grid },
        title: { display: true, text: 'Litres', color: this.colors().text },
        ticks: { color: this.colors().text, precision: 0 },
      },
    },
  }));
  selectPoint(event: { active?: object[] }) {
    const index = (event.active?.[0] as { index?: number } | undefined)?.index;
    if (index !== undefined) {
      const b = this.report()?.buckets[index];
      if (b) this.selectBucket(b);
    }
  }
}

/** The Monday of the week a date is in. */
function monday(on: string): string {
  const d = new Date(on);
  if (!Number.isFinite(d.getTime())) return on;
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
